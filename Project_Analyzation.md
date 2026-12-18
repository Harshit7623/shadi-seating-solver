This project sits at the intersection of **Neuro-Symbolic AI** and **Combinatorial Optimization**: an AI agent translates chaotic, unstructured human wedding rules into mathematically verified constraints, and a deterministic solver finds the provably optimal (or minimally disruptive) floorplan for 400 guests inside a serverless AWS workflow.

## **1\. Prerequisites & How Every Stack Component Works**

### **Local & AWS Account Setup Prerequisites**

> * **AWS Account & Credits:** New AWS accounts start with **\$100 in sign-up credits** and can unlock an extra **\$20 per activity** across any five of seven guided Console Home tasks—including **AWS Amplify**, **Amazon DynamoDB**, **AWS Lambda**, **Amazon Bedrock**, and **AWS Budgets**—bringing total Free Tier credits up to **\$200**. Doing the **AWS Budgets** activity first gives you both \$20 in credits and billing alerts.  
> * **Local Toolchain:** Python **3.10–3.14**, **Node.js 20+** (for the React frontend), **Docker** (required by AWS SAM CLI to build and test container-packaged Lambda functions locally), **AWS CLI**, and **AWS SAM CLI**.  
> * **Amazon Bedrock & IAM Access:** Strands Agents defaults to Amazon Bedrock. Ensure foundation model access (e.g., Claude Sonnet/Haiku) is enabled in your target AWS region and that your IAM role/profile has both bedrock:InvokeModel and bedrock:ConverseStream permissions. (If you prefer avoiding Bedrock setup during local dev, Strands also supports pluggable providers via pip install strands-agents\[gemini\], \[openai\], \[anthropic\], or \[litellm\].)

### **How Each Layer Works Under the Hood**

| Component | Package / Service | How It Works in This System |
| :---- | :---- | :---- |
| **AWS Strands Agents SDK** | pip install strands-agents | Open-source agent SDK built around three primitives: a **Model**, a **System Prompt**, and **Tools** (Python functions decorated with @tool or MCP servers). When given raw Hinglish text, the agent calls our custom roster-lookup tool to verify real guest IDs and enforces strict **Pydantic structured outputs** so malformed JSON never reaches the solver. |
| **Google OR-Tools CP-SAT** | pip install ortools | A hybrid **Constraint Programming \+ Boolean Satisfiability (SAT)** engine using **lazy clause generation** and parallel search workers. It operates strictly on integers (so any fractional weights or distances are scaled up to integers), evaluates millions of table combinations via constraint propagation, and returns provably optimal or feasible integer assignments. |
| **AWS Lambda (Container Image)** | PackageType: Image via SAM | Because ortools bundles compiled C++ binaries that easily bloat standard zip layers, packaging the solver Lambda as a Docker image lets sam build compile it cleanly locally and sam deploy push it to Amazon ECR. |
| **AWS Step Functions (Express)** | Synchronous Express Workflow (StartSyncExecution) | Orchestrates the multi-step pipeline (ParseRule → StrictSolver → FeasibilityCheck → optional RelaxAndResolve → PersistPlan) defined in Amazon States Language (ASL JSON). Unlike async Standard workflows, **Synchronous Express Workflows** run directly behind an API Gateway HTTP API and return the final JSON seating plan inside the same HTTP response. |
| **AWS SAM CLI** | template.yaml \+ sam local | Defines Lambda, API Gateway, DynamoDB, IAM roles, and Step Functions (with DefinitionSubstitutions to inject Lambda ARNs dynamically) in one Infrastructure-as-Code file. You can test Lambda and API Gateway locally via sam local start-api; since SAM CLI does not emulate Step Functions natively, test workflows either against a deployed dev stack or with the amazon/aws-stepfunctions-local Docker image. |
| **Amazon DynamoDB** | Single-Table NoSQL | Stores the hall geometry, guest parties, active constraints, and versioned plans (PLAN\#v1, PLAN\#v2) under one partition key (EVENT\#\<id\>). Every re-solve fetches the entire event in a single fast Query call and writes a new plan snapshot so diffs can be computed cleanly. |
| **AWS Amplify** | Managed Web Hosting | Connects to your Git repo (or zip upload) to automatically build and host the React \+ Tailwind banquet floorplan on a live HTTPS URL with zero server setup. |

## **2\. The Exact Technical Problem the Idea Portrays**

Most hackathon seating apps fail to impress judges because they look like CRUD dashboards with drag-and-drop. Framed accurately, **Shaadi Seating Solver** tackles **four well-known computer science problems** colliding inside one winter event:

> 1. **NP-Hard Bin Packing with Conflict & Affinity Graphs:** Seating 400 guests across 50 tables is a variant of the **Generalized Assignment / Bin Packing Problem with Conflicts**. Guests arrive in indivisible family units of varying sizes, wheelchairs consume extra physical floor clearance around table perimeters, rivalries form negative graph edges (Graph Coloring / Keep-Apart), and close relatives form positive clustering edges (Keep-Together).  
> 2. **Contested Multi-Objective Resource Allocation:** In a winter wedding, warm tables near patio heaters are scarce while entrance-adjacent draught tables are undesirable. Everyone wants the warm zone, turning seating into a **fairness-weighted utility maximization** problem where elderly guests and infants must deterministically outrank young friend groups.  
> 3. **Dynamic Re-Optimization with Minimal Perturbation (Stability):** A static seating chart breaks the moment a family of 6 RSVPs on the morning of the wedding. Naive solvers compute a brand-new solution from scratch, reshuffling 120 guests and ruining printed place cards. The real engineering problem is **online incremental re-optimization**: fitting newcomers while minimizing total seats disrupted.  
> 4. **Neuro-Symbolic Translation & Infeasibility Diagnosis:** Humans express rules ambiguously in natural language (*"Verma uncle aur Sharma uncle ko alag bithao, Dadi ko thandi hawa se bachao"*). Furthermore, when accumulated rules become mathematically impossible to satisfy simultaneously, a standard solver simply returns INFEASIBLE—leaving the user clueless about *which* two rules clashed.

## **3\. How We Solve It: Methods & Algorithms Mapped to the Stack**

| Sub-Problem | Method / Algorithm | Why It Works & Where It Runs |
| :---- | :---- | :---- |
| **State-Space Explosion** (400 guests $\times$ 50 tables \= 20,000 vars) | **Party-Level Aggregation** | Grouping indivisible families/couples into \~95 **Parties** cuts binary decision variables ${x}_{p,t}\in \{0,1\}$ by \~75% (down to \~4,750 vars), letting CP-SAT solve to optimality in **under 1 second** inside Lambda. |
| **Hard Constraints & Warmth Contention** | **Integer Linear Programming via CP-SAT** | Models table capacity \+ wheelchair clearance ($\sum\limits_{p}^{}(siz{e}_{p}+{w}_{p}){x}_{p,t}\leq {C}_{t}$), draught bans, and pairwise uncle rivalries (${x}_{{p}_{1},t}+{x}_{{p}_{2},t}\leq 1$) alongside a tiered warmth utility objective. |
| **Minimal-Disruption Late RSVPs** | **Phase-Saving Warm Start (AddHint) \+ Stability Anchor Penalty** | Feeds the previous plan into CP-SAT using AddHint (warm-starting variable branching) and adds an objective bonus ${W}_{anchor}\cdot I(t={t}_{p}^{prev})$ for keeping existing parties at their current tables. The solver performs surgical 1-to-2 table swaps instead of full reshuffles. |
| **Ambiguous Natural Language** | **Tool-Grounded Neuro-Symbolic Agent (Strands Agents)** | The LLM never assigns seats. Instead, it invokes @tool lookup\_guest\_parties to ground surnames/relations to exact party\_id keys and outputs Pydantic-validated constraint objects. |
| **Over-Constrained / Impossible Layouts** | **Two-Stage Step Functions Fallback (Weighted Slack Minimization \+ UNSAT Core)** | Stage 1 runs strict CP-SAT. If INFEASIBLE, Step Functions branches automatically to Stage 2: each user constraint gets a reified enforcement literal via OnlyEnforceIf(). We run weighted slack minimization (the most reliable method in OR-Tools to respect rule priorities) and optionally extract the conflicting rule subset via add\_assumptions() \+ sufficient\_assumptions\_for\_infeasibility() (with cp\_model\_presolve=False and num\_search\_workers=1 to ensure clean minimal cores). |

## **4\. Feature Blueprint: Core vs. Standout Novelty**

### **Core Features (Essential for a Complete, Usable App)**

> * **Interactive Winter Floorplan (SVG):** Color-coded tables showing thermal comfort (warm amber near heaters, neutral ivory center, chilly blue near entrance doors), seat fill rings, wheelchair badges, and click-to-inspect party lists.  
> * **Hinglish / English Rule Composer:** Type or click preset rules (*"Keep Verma & Sharma uncles apart"*, *"Dadi away from entrance"*) and immediately see validated **Constraint Badges** linked to real guest IDs.  
> * **Live Re-Solve & Diff Highlighting:** Adding a late RSVP animates only the tables that changed and generates a clean **Change Log** (*"Moved College Friends T04 → T19 to fit Gupta Family \+6 in Warm Zone"*).  
> * **One-Click Demo Simulator:** Pre-seeded 390-guest Indian winter wedding with instant reset and trigger buttons so your 3-minute demo video has zero typing delays or API risk.

### **Novelty & Standout Features (What Makes Judges Remember You)**

Pick **2 or 3** of these—they require small, surgical additions to the solver and UI but elevate the project far above standard hackathon entries:

> 1. **Interactive "Drag-the-Heater" Thermal Field Re-Optimization**  
   Instead of hardcoding static WARM / DRAUGHT labels on tables, calculate a continuous integer **Thermal Comfort Score ($0–100$)** for every table from Euclidean distances to movable patio heaters and the open lawn entrance:

   $$Comfor{t}_{t}=clamp\left({50+\sum\limits_{h\in Heaters}^{}\frac{{K}_{heat}}{d(t,h{)}^{2}+1}-\sum\limits_{e\in Entrances}^{}\frac{{K}_{cold}}{d(t,e{)}^{2}+1},0,100}\right)$$  
   *   
   * **Why it wows:** In the demo video, drag a patio heater icon to the other side of the hall, release the mouse, and watch CP-SAT dynamically shift elderly tables toward the new warm zone in under a second.  
> 2. **"Diplomatic Trade-Off" Conflict Explainer (UNSAT Core \+ Strands Negotiator)**  
   * When a late RSVP makes the rules mathematically impossible (e.g., 10 wheelchair guests but only 8 accessible slots, or too many VIPs demanding the same 4 warm tables), the solver identifies the exact conflicting rules via slack/UNSAT analysis.  
   * Strands Agents turns that mathematical conflict into **two actionable, one-click compromise cards** written like a calm wedding planner:  
     * *Option A (Zero hard breaks):* Split the late-arriving party across two adjacent warm tables (T08 \+ T09).  
     * *Option B (1 soft compromise):* Keep the party together at T14 (neutral zone) and move a portable heater nearby.  
> 3. **"Chaos Cap" Disruption Budget Slider**  
   * Give the host a live slider: **"Max Existing Tables Allowed to Move: $K\in \{0,1,2,5,Unlimited\}$"**.

   Behind the scenes, this adds a single linear cardinality constraint to CP-SAT:

   $$\sum\limits_{p\in {P}_{existing}}^{}(1-{x}_{p,{t}_{p}^{prev}})\leq K$$

   *   
   * **Why it wows:** Judges immediately grasp the real-world Pareto trade-off—moving $K=0$ tables drops warmth fairness to 72%, while allowing just $K=2$ table swaps jumps fairness back to 96%.  
> 4. **"Under the Hood" Live AWS Trace Drawer**  
   * A collapsible side panel displaying the live **Step Functions Execution ARN**, which branch fired (Strict Path vs. Relax Fallback Path), CP-SAT solve latency in milliseconds, and the exact Pydantic JSON emitted by Strands Agents. It makes your AWS architecture visually undeniable right inside the app during the 3-minute video.