That said, there are **4 genuine blockers** that will crash on real AWS or cause subtle state bugs, plus **4 logic/tuning fixes** you should patch before Phase 3A deploy.

## **1\. Critical Blockers (Must Fix Before Deploying to AWS)**

### **1\. repo.py — transact\_write\_items Will Crash Immediately on Real DynamoDB**

You initialized self.client \= self.table.meta.client (the **low-level** botocore DynamoDB client) and passed raw Python dicts directly into self.client.transact\_write\_items(TransactItems=items).

> * Unlike self.table.put\_item(...), the low-level client does **not** run automatic type serialization—it expects DynamoDB AttributeValue maps ({"PK": {"S": "EVENT\#default"}}, {"event\_version": {"N": "1"}}).  
> * Every transactional method (initialize\_event, replace\_event, create\_plan, set\_plan\_status) will throw ParamValidationError the moment it hits real AWS.  
> * **Fix:** Serialize Item, Key, and ExpressionAttributeValues with boto3.dynamodb.types.TypeSerializer inside \_transact (and strip None values from \_plan\_item / \_job\_item or handle NULL deliberately).

### **2\. template.yaml — Double :\* on WorkflowLogGroupPolicy (and Check Indentation/Paths)**

> * In CloudFormation, \!GetAtt WorkflowLogGroup.Arn **already ends with :\***. Writing "Resource": "\${WorkflowLogGroup.Arn}:\*" produces ...:\*:\*", which breaks IAM resource matching or stack deployment. Remove the extra :\* (or let Step Functions manage /aws/vendedlogs/states/\* delivery automatically).  
> * **Verify file indentation & paths:** Several list hyphens (- AttributeName, \- Statement, \- Effect) appear at column 0 in what you pasted—if that isn't just a copy-paste artifact, sam validate \--lint will fail. Also verify template.yaml's location: DefinitionUri: infra/state\_machine.asl.json assumes template.yaml is at the **repo root** alongside a root Dockerfile (not inside infra/).

### **3\. repo.py \+ asl.json — Duplicate Candidate on Retry & Infinite Poll Risk on Stale Jobs**

Two Step Functions edge cases hide between VerifyAndPersist, FinishStale, and repo.py:

> * **Duplicate candidate on Lambda retry:** VerifyAndPersist has MaxAttempts: 2, and create\_plan only checks \#status \= :running AND event\_version \= :event\_version on JOB\#\<jobId\>. Because \_job\_item writes "plan\_version": None on creation, if create\_plan succeeds in DynamoDB but the Lambda response drops before reaching Step Functions, a retry can create a **second candidate plan** (PLAN\#v+1) for the same job.  
  * **Fix:** Omit plan\_version from \_job\_item when None, and add AND attribute\_not\_exists(plan\_version) to the JOB\#\<jobId\> condition inside create\_plan.  
> * **Polling hang on FinishStale:** When VerifyAndPersist returns {"persisted": false} (e.g., reset happened mid-solve), Step Functions exits cleanly via FinishStale. Double-check services.py to confirm VerifyAndPersist **explicitly transitions JOB\#\<jobId\> out of RUNNING** (e.g., to STALE or CANCELLED) before returning persisted: false—otherwise browser polling on GET /jobs/{jobId} spins forever.

### **4\. asl.json — Strict Null Keys Required Because Every Task Uses "ResultPath": "\$"**

Because PrepareSolve, StrictSolve, and VerifyAndPersist overwrite the entire state object ("ResultPath": "\$"), every Lambda response **must explicitly include null keys** (e.g., "basePlanVersion": null, "chaosCap": null) rather than using Pydantic exclude\_none=True. If any key referenced by a downstream .\$ expression is missing, Step Functions throws States.Runtime and routes the job to MarkFailed.

## **2\. Logic & Correctness Issues (Solver, Verifier, Repo)**

### **5\. solver.py vs. verifier.py — Three Constraint Drift Traps**

> * **Strength mismatch on MIN\_COMFORT and LOCK\_TABLE:** verifier.py skips any constraint where strength \!= HARD, but solver.py's \_eligible\_tables() enforces **all** MIN\_COMFORT and LOCK\_TABLE rules as hard regardless of strength. Check constraint.strength \== ConstraintStrength.HARD in \_eligible\_tables() (or disallow soft strength on those two kinds in models.py).  
> * **Silent overwrite of conflicting LOCK\_TABLE rules:** locked\_tables\[constraint.parties\[0\]\] \= constraint.table\_id silently overwrites an earlier lock on the same party. If a party is locked to two different tables, the solver succeeds on the second lock while verifier.py rejects it with LOCKED\_TABLE. Track locked tables as a set\[str\] per party; if len(locks) \> 1, eligible tables should be \[\] (properly infeasible).  
> * **Missing ACCESSIBLE constraint kind:** Neither solver.py nor verifier.py handles an explicit ACCESSIBLE constraint kind (only party.wheelchair\_count \> 0). Check models.py—if your ConstraintKind enum includes an accessible-placement chip (for example, placing an elderly guest without a wheelchair at an accessible table), both files currently ignore it.

### **6\. solver.py — Objective Scaling May Make Replans Too Aggressive**

Check the math in your objective function:

> * Comfort score per guest \= priority\_factor \* table.comfort where priority\_factor is 10..53 and table.comfort is 0..100 → **1,000 to 5,300 per guest**.  
> * STAY\_REWARD\_PER\_GUEST is only **100**.  
> * Moving even a normal guest (priority\_factor \= 10\) to a table that is just **11 comfort points warmer** earns \+110 \> 100, beating the stay reward. On a late RSVP with chaos\_cap \= 20 or Unlimited, CP-SAT may burn the entire movement budget reshuffling unrelated parties for tiny comfort bumps instead of doing a clean, surgical swap.  
> * Similarly, \_soft\_separate\_terms penalizes by max(1, constraint.weight), which will be completely drowned out by comfort scores unless constraint.weight is scaled in the thousands.  
> * **Action:** Inspect your Phase 2 benchmark output for moved\_existing\_guests at K \= 20, 50, Unlimited. If it moves way more guests than necessary, raise STAY\_REWARD\_PER\_GUEST (e.g., 800–1500) and re-benchmark.

### **7\. repo.py — Old Active Plan Keeps status \= ACTIVE After Accepting a Candidate**

In set\_plan\_status(..., update\_active\_plan=True), you update PLAN\#\<new\> to ACTIVE and update META.active\_plan\_version, but PLAN\#\<base\> stays status \= ACTIVE in DynamoDB forever.

> * If your UI or list\_plans() inspects plan statuses, you'll see two ACTIVE plans. Either add a third transaction item updating PLAN\#\<base\> to SUPERSEDED (if your enum has it), or ensure all API routes read active status strictly from META.active\_plan\_version.  
> * Also minor: list\_jobs() does not overlay top-level item.get("plan\_version") the way get\_job() does, and update\_job() does not write top-level plan\_version—keep both in sync so get\_job() and list\_jobs() always match.

### **8\. verifier.py \+ solver.py — Two Small Defensive Checks**

> * In solver.py line 90 (PREFER\_WARM), parties\_by\_id\[party\_id\] will raise a raw KeyError if an unknown party ID ever reaches the solver; validate all constraint party IDs and table IDs in \_precheck as well as in models.py.  
> * In verifier.py's verify\_plan, also verify plan.base\_plan\_version \== (previous\_plan.plan\_version if previous\_plan else None).

## **3\. IAM & Paid-Plan Hygiene in template.yaml**

Before Phase 3B / Phase 7 freeze, tighten four small items:

> * **Trim excess IAM actions:** SolverFunction only needs dynamodb:GetItem and dynamodb:PutItem (not UpdateItem, Query, TransactWriteItems). ApiFunction doesn't use dynamodb:Scan or dynamodb:BatchWriteItem.  
> * **Narrow WorkflowRole logging:** Replace logs:\* with the standard Step Functions log delivery actions (logs:CreateLogDelivery, logs:GetLogDelivery, logs:UpdateLogDelivery, logs:DeleteLogDelivery, logs:ListLogDeliveries, logs:PutResourcePolicy, logs:DescribeResourcePolicies, logs:DescribeLogGroups).  
> * **DeletionPolicy: Retain on SeatingTable:** Totally fine during development, just remember sam delete after judging will leave the table behind unless you change it to Delete or remove the table manually.  
> * **CORS AllowOrigins:** Remember to parameterize or add your Amplify HTTPS domain in Phase 6 (and add RetentionInDays: 7 log groups for ApiFunction and SolverFunction if you want clean cleanup).

Compare this list with Kimi K3.1 Pro's audit when it finishes—especially items **\#1 (TypeSerializer in repo.py)**, **\#2 (WorkflowLogGroup.Arn double :\*)**, **\#3 (retry idempotency \+ FinishStale)**, and **\#6 (STAY\_REWARD\_PER\_GUEST scaling)**. If you want, share services.py, models.py, and your Phase 2 Chaos Cap benchmark output next and I'll verify those too.