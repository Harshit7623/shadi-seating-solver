# Infrastructure & Workflow Orchestration

AWS SAM template ([`../template.yaml`](../template.yaml)) and Step Functions Standard Workflow ([`state_machine.asl.json`](state_machine.asl.json)) orchestrating asynchronous constraint solving, independent verification, and atomic persistence.

## Step Functions State Machine (`state_machine.asl.json`)

Every state transition passes **identifiers only** (`eventId`, `eventVersion`, `jobId`, `basePlanVersion`, `chaosCap`, `requestId`) — never full guest lists or seating assignments. Heavy payloads live in DynamoDB, keeping execution history tiny and avoiding Step Functions payload limits.

```mermaid
flowchart TD
    Start(["StartExecution (from POST /solves)"]) --> PrepareSolve["PrepareSolve<br/>(ApiFunction: task=prepare)"]
    PrepareSolve --> StrictSolve["StrictSolve<br/>(SolverFunction: OR-Tools CP-SAT)"]
    PrepareSolve -. Catch States.ALL .-> MarkFailed["MarkFailed<br/>(ApiFunction: task=mark_failed)"]

    StrictSolve --> RouteBySolverStatus{"RouteBySolverStatus"}
    StrictSolve -. Catch States.ALL .-> MarkFailed

    RouteBySolverStatus -- "OPTIMAL / FEASIBLE" --> VerifyAndPersist["VerifyAndPersist<br/>(ApiFunction: task=verify_and_persist)"]
    RouteBySolverStatus -- "INFEASIBLE" --> MarkInfeasible["MarkInfeasible<br/>(ApiFunction: task=mark_infeasible)"]
    RouteBySolverStatus -- "UNKNOWN" --> MarkTimedOut["MarkTimedOut<br/>(ApiFunction: task=mark_timed_out)"]
    RouteBySolverStatus -- "Default" --> UnexpectedSolverStatus["UnexpectedSolverStatus<br/>(Pass: SOLVER_BAD_STATUS)"]
    UnexpectedSolverStatus --> MarkFailed

    VerifyAndPersist --> RouteByPersistResult{"RouteByPersistResult<br/>($.persisted == true?)"}
    VerifyAndPersist -. Catch States.ALL .-> MarkFailed

    RouteByPersistResult -- "true" --> MarkSucceeded["MarkSucceeded<br/>(ApiFunction: task=mark_succeeded)"]
    RouteByPersistResult -- "false (stale)" --> FinishStale(["FinishStale (Succeed)"])

    MarkSucceeded -. Catch States.ALL .-> MarkFailed
    MarkSucceeded --> Done(["End"])
    MarkInfeasible --> Done
    MarkTimedOut --> Done
    MarkFailed --> Done
```

### Retry & Fault-Tolerance Policy

| State | Lambda Target | Retry Policy | Catch Route |
| --- | --- | --- | --- |
| `PrepareSolve` | `ApiFunction` | Transient Lambda errors, 2 attempts, 1s × 2.0 backoff | `MarkFailed` |
| `StrictSolve` | `SolverFunction` | Transient Lambda errors, 1 attempt, 1s × 2.0 backoff | `MarkFailed` |
| `VerifyAndPersist` | `ApiFunction` | Transient Lambda errors, 2 attempts, 1s × 2.0 backoff | `MarkFailed` |
| `MarkSucceeded` | `ApiFunction` | Transient Lambda errors, 2 attempts, 1s × 2.0 backoff | `MarkFailed` |
| `MarkInfeasible` | `ApiFunction` | Transient Lambda errors, 2 attempts, 1s × 2.0 backoff | Terminal |
| `MarkTimedOut` | `ApiFunction` | Transient Lambda errors, 2 attempts, 1s × 2.0 backoff | Terminal |
| `MarkFailed` | `ApiFunction` | Transient Lambda errors, 2 attempts, 1s × 2.0 backoff | Terminal |

### Idempotency & Staleness Guards

- Step Functions execution name equals `jobId`, preventing duplicate executions for the same job.
- `SolverFunction` writes `RESULT#<jobId>` with `ConditionExpression: attribute_not_exists(PK)` so retries do not overwrite an already saved result.
- If the event changes (`event_version` or `active_plan_version` shifts) while solving, `VerifyAndPersist` marks the job `STALE`, returns `persisted: false`, and exits cleanly through `FinishStale` without mutating the live plan.

## CloudFormation / SAM Resources (`template.yaml`)

| Logical ID | AWS Resource | Key Configuration |
| --- | --- | --- |
| `SeatingTable` | `AWS::DynamoDB::Table` | `PAY_PER_REQUEST`, composite key `(PK, SK)`, SSE enabled, `DeletionPolicy: Retain`, `UpdateReplacePolicy: Retain` |
| `HttpApi` | `AWS::Serverless::HttpApi` | `$default` stage; CORS allows `http://localhost:5173`, `http://127.0.0.1:5173`, and the Amplify origin |
| `ApiFunction` | `AWS::Serverless::Function` | Python 3.12, 512 MB, 30 s timeout, `BuildMethod: makefile`, scoped DynamoDB + `states:StartExecution` |
| `SolverFunction` | `AWS::Serverless::Function` | Container image (`Dockerfile`), 2048 MB, 30 s timeout, DynamoDB `GetItem` + `PutItem` only |
| `SolveStateMachine` | `AWS::Serverless::StateMachine` | `STANDARD`, `Level: ERROR` logging with `IncludeExecutionData: false` |
| `WorkflowLogGroup` | `AWS::Logs::LogGroup` | `/aws/vendedlogs/states/${AWS::StackName}-solve`, 7-day retention |
| `WorkflowLogGroupPolicy` | `AWS::Logs::ResourcePolicy` | Allows `delivery.logs.amazonaws.com` to write logs to `WorkflowLogGroup.Arn` |
| `WorkflowRole` | `AWS::IAM::Role` | Invokes `ApiFunction` and `SolverFunction` + CloudWatch Logs delivery permissions |

### Packaging Hygiene

- **API Lambda ([`../Makefile`](../Makefile)):** copies only `backend/__init__.py`, `backend/domain/*.py`, and `backend/api_lambda/*.py`, then installs [`../requirements.txt`](../requirements.txt) (`pydantic==2.14.4`).
- **Solver Image ([`../Dockerfile`](../Dockerfile)):** builds from `public.ecr.aws/lambda/python:3.12`, installs [`../requirements-solver.txt`](../requirements-solver.txt) (`pydantic==2.14.4`, `ortools==9.15.6755`), and copies backend Python modules.
- **Ignore files:** [`.samignore`](../.samignore) and [`.dockerignore`](../.dockerignore) exclude `frontend/`, `.venv/`, tests, scripts, docs, and caches.

### Stack Outputs

- `ApiBaseUrl` — HTTPS base URL for the HTTP API (`VITE_API_BASE_URL` in frontend)
- `TableName` — DynamoDB table name
- `SolverFunctionName` — Solver Lambda function name
- `StateMachineArn` — Step Functions ARN
- `WorkflowLogGroupName` — CloudWatch log group name

## Deploying with AWS SAM

```bash
# From the repository root (requires Docker for SolverFunction and AWS SAM CLI)
sam build
sam deploy --guided
```

After deployment, set `VITE_API_BASE_URL` in `frontend/.env.local` to the `ApiBaseUrl` output value (and update `CorsConfiguration.AllowOrigins` in `template.yaml` if hosting the frontend on a new origin).

## IAM Audit Guardrails

Automated checks in [`../backend/tests/test_repository_and_workflow_audit.py`](../backend/tests/test_repository_and_workflow_audit.py) assert that `template.yaml` does not grant `logs:*`, `dynamodb:Scan`, `dynamodb:DescribeTable`, or `dynamodb:BatchWriteItem`, and keeps `WorkflowLogGroup.Arn` suffix-clean.
