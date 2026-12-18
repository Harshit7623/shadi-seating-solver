This is a disciplined, winnable scope. Cutting Strands/Bedrock, NL parsing, drag-the-heater, and auth strips out the highest-variance hackathon risks while keeping the exact things judges reward: a genuinely hard optimization problem (CP-SAT \+ guest-based Chaos Cap), real cloud architecture (Standard Step Functions \+ dual-artifact Lambda \+ DynamoDB versioning), and a zero-fluff demo flow that finishes cleanly by Sunday.

Before you start Phase 0, lock down **five subtle engineering traps** hidden in this architecture so you don't hit rework on Saturday afternoon.

## **5 Pre-Code Guardrails to Lock Down First**

### **1\. Keep domain/ Completely Free of ortools**

Your two-artifact split (thin Python zip Lambda for API/workflow \+ Docker container Lambda for OR-Tools) is the right call, and both artifacts need the exact same Pydantic contracts, seed generator, independent verifier, and diff calculator.

* Put all contracts, fixture generation, verification, and diff logic in a pure-Python backend/domain/ package (pydantic only, zero ortools imports).  
* Import domain/ into both the API/workflow zip Lambda and the Solver container Lambda. That keeps your zip Lambda cold starts fast while ensuring VerifyAndPersist genuinely verifies the solver's output independently.

### **2\. Pass Only Keys Through Step Functions (256 KB Payload Cap)**

Standard Step Functions enforces a strict **256 KB payload limit** per state transition. A 390-guest roster plus a full assignment map is small enough at first (\~30–50 KB), but adding diff payloads or extra metadata can silently creep up or bloat Step Functions execution history.

* Keep Step Functions state minimal: pass { eventId, eventVersion, jobId, basePlanVersion, chaosCap, requestId } between states.  
* Have PrepareSolve, StrictSolve, and VerifyAndPersist read/write full rosters and plans directly in DynamoDB.

### **3\. Make Reset & Stale-Job Protection Atomic via eventVersion**

To guarantee *"failed, timed-out, or stale executions never replace the active plan"* and *"reset invalidates unfinished older jobs"*:

* Store a single **META item** (PK=EVENT\#default, SK=META) holding eventVersion (strictly monotonic integer, **never reset back to 1**—increment on every late RSVP, rule edit, *and* reset), activePlanVersion (null after reset), and latestPlanVersion.  
* Store each event state snapshot (EVENT\#default, SK=SNAPSHOT\#v{eventVersion}) as a single DynamoDB item (\~25 KB, well under the 400 KB item limit). That makes POST /event/reset a single atomic write instead of deleting and rewriting \~165 individual party/table rows—eliminating partial-reset bugs completely.  
* Use TransactWriteItems with condition checks on both transitions:  
  * **Auto-activating the initial plan (VerifyAndPersist when basePlanVersion is null):** condition META.eventVersion \= :ev AND attribute\_not\_exists(META.activePlanVersion) (or META.activePlanVersion \= :null).  
  * **Activating a replan candidate (POST /plans/{planVersion}/accept):** condition META.eventVersion \= :ev AND META.activePlanVersion \= :basePlanVersion and CANDIDATE.status \= "CANDIDATE". If anything changed underneath, DynamoDB throws TransactionCanceledException and you return 409 Conflict cleanly.

### **4\. Give the Solver Container Lambda 2048–3008 MB of Memory**

In AWS Lambda, CPU scales directly with memory allocation (\~1 full vCPU at 1769 MB; \~1.7 vCPUs at 3008 MB). Running OR-Tools CP-SAT on a 512 MB Lambda starves it of CPU, inflating both cold starts and solve times.

* Configure the Solver Container Lambda at **2048 MB or 3008 MB** (costs pennies on Free Tier credits).  
* Set solver.parameters.random\_seed \= 42 and test num\_search\_workers \= 1 vs 2 in Phase 2\. Note a quiet OR-Tools quirk: multi-worker CP-SAT with a time limit is *not* bit-for-bit deterministic across runs even with a fixed seed, whereas num\_search\_workers \= 1 is. Since your tests assert correctness properties rather than exact seat IDs, pick whichever hits OPTIMAL or high-quality FEASIBLE fastest during your Phase 2 benchmark.

### **5\. Clarify One Small Detail in Your Phase 1–2 Contracts**

* **Wheelchair capacity math:** Confirm that wheelchair users are *included* in party.size (e.g., a family of 4 with 1 wheelchair has size \= 4, wheelchair\_count \= 1), and enforce two separate clean inequalities per table:  
  \$\$\\sum\_{p} \\text{size}\_p \\cdot x\_{p,t} \\le \\text{capacity}\_t \\quad \\text{and} \\quad \\sum\_{p} \\text{wheelchair\\\_count}\_p \\cdot x\_{p,t} \\le \\text{wheelchair\\\_capacity}\_t\$\$  
  along with x\[p, t\] \== 0 whenever party.wheelchair\_count is greater than 0 and table.accessible is False.  
* **Constraint mutations API:** Your committed features include *"editable constraint chips"*, and Phase 3/5 list GET /event, POST /event/reset, POST /solves, GET /jobs/{jobId}, GET /plans/current, POST /late-rsvp, and POST /plans/{planVersion}/accept. Add one lightweight route—PUT /event/constraints (or pass constraint toggles directly in POST /solves / PATCH /event/constraints incrementing eventVersion)—so toggling or editing chips persists cleanly across page refreshes and invalidates stale candidates consistently.

## **Recommended Monorepo Layout (Ready for Phase 0 & 1\)**

```
shaadi-seating-solver/
├── backend/
│   ├── domain/                  # Pure Python (Pydantic only, zero OR-Tools)
│   │   ├── models.py            # Party, Table, Constraint, Event, Plan, Job, Diff
│   │   ├── seed.py              # Deterministic 390+6 guest & 40-table generator
│   │   ├── verifier.py          # Independent hard-constraint & Chaos Cap checker
│   │   └── diff.py              # Pure assignment-map diff & comfort metrics
│   ├── api_lambda/              # Zip Lambda artifact (API + Step Functions tasks)
│   │   ├── handler.py           # HTTP API routes + PrepareSolve/VerifyAndPersist/Mark*
│   │   └── repo.py              # DynamoDB single-table access + paginated queries
│   ├── solver_lambda/           # Container Lambda artifact (OR-Tools CP-SAT)
│   │   ├── Dockerfile           # python:3.12-slim + ortools + domain/
│   │   ├── solver.py            # Pure CP-SAT model, hints, Chaos Cap
│   │   └── handler.py           # Lambda entrypoint for StrictSolve
│   └── tests/                   # Pytest suite (Phase 1 fixture + Phase 2 solver tests)
├── infra/
│   ├── template.yaml            # AWS SAM (API Gateway, DynamoDB, 2 Lambdas, SFN)
│   └── state_machine.asl.json   # Standard Step Functions ASL definition
└── frontend/                    # React + TypeScript + Vite + Tailwind + SVG + Playwright
```

With Friday night already ticking (past 10:45 PM IST), knocking out **Phase 0 preflight \+ Phase 1 contracts & seed generator** tonight puts you cleanly on track to finish **Phases 2 and 3** tomorrow.

**Changes that can be made :**

2\. Build the vertical slice synchronously first. Async Standard Step Functions plus job records, polling, event versioning and stale-job invalidation is the most expensive part of the plan. Have the API Lambda invoke the solver Lambda directly (a 5-second solve fits inside API Gateway's 30-second limit), get the whole flow working in the browser, then wrap it in Step Functions as a swap. The solver contract doesn't change, so if the workflow slips on Sunday you still have a working demo. The Step Functions graph in the video is good AWS evidence, but it shouldn't be what the demo depends on.

3\. The 400-place hall is too tight. 396 guests in 400 seats is 99% full, with indivisible parties. That risks infeasibility from packing alone, and it leaves the solver almost no room to make warmth trade-offs, so the diffs may look dull. Test this in Phase 1 before building anything else. I'd give the hall about 430 to 440 places. Note that K=0 will almost certainly be infeasible for a six-person family, which is fine for the demo, but the UI needs a clear message ("no room without moving someone") instead of a generic error.

4\. Your verifier lives in the wrong place. The plan puts verification in the solver container, but VerifyAndPersist runs in the zip Lambda. Make the verifier, diff and contract code a shared pure-Python package with no OR-Tools dependency, and ship it in both.

5\. You've cut the differentiators. Strands, Bedrock and the Hinglish rule input were the "AI" story, and the past winners were agentic. Without them, the pitch is a constraint solver with chips. I agree with deferring them, but I'd keep one small, flagged stretch: a single Bedrock Converse call that turns one sentence into one chip, with the preset chips as a fallback. Put it after Phase 5 and above the animations and trace drawer in the cut order.

