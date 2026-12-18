# Shaadi Seating Solver: Build Plan

*Solo build for Amazon Winter Hacks. Target: one working flow on AWS, a live link, and a 3-minute video by Sunday. Confirm the exact deadline time and time zone on the hackathon page tonight.*

## 1. Summary and success criteria

**The person:** a host (or the family organiser) planning a winter wedding for about 400 guests, with a draughty hall, scarce warm tables, wheelchair users, feuding uncles, and RSVPs that keep changing.

**The moment:** it is the morning of the wedding, a family of six RSVPs late, and the printed place cards are already done. The host needs everyone seated without reshuffling the whole room.

**The product:** the host types rules in plain English or Hinglish. An AI agent turns them into structured constraints, the host confirms them, and a deterministic solver produces a seating plan. When a late RSVP arrives, the solver fits the newcomers while moving as few existing guests as possible.

**Core design principle:** the LLM only translates and explains. The solver decides. This makes results reliable, testable offline, and easy to explain to judges.

**The project is done when:**

1. A 400-guest seed event can be solved from the browser in about 5 seconds or less.
2. Typed rules appear as editable constraint chips that reference real guests.
3. A late RSVP re-solves with minimal movement and highlights exactly who moved.
4. The heater drag, Chaos Cap slider, and trace drawer work on the live link.
5. A 3-minute video shows all of it and shows where AWS fits.

## 2. Scope

**Must have (the flow the video depends on)**

- Guests grouped into parties (a family or couple is one indivisible unit).
- Hall with tables: capacity, position, accessibility, and a computed warmth score.
- Rule composer with a parse, confirm, edit loop.
- Solver with hard rules plus soft preferences.
- SVG hall view with click-to-inspect tables.
- Late RSVP re-solve with a diff and change log.
- Demo simulator buttons (reset, inject late RSVP, drag heater).

**Should have (novelty, build in this order)**

1. **Drag-the-heater:** warmth recomputes from heater positions and the plan shifts.
2. **Chaos Cap slider:** the maximum number of existing guests allowed to move.
3. **Under-the-hood trace drawer:** solve time, solver status, path taken, parsed JSON, plan version.

**Stretch (only if Saturday finishes early)**

- Step Functions Express workflow wrapping solve, check, and relax.
- Strands “negotiator” that writes two compromise options when rules conflict.
- Plan version history with undo.

**Cut entirely:** auth and accounts, payments, mobile polish, drag-and-drop manual seating, multi-event management, real guest import. Access the event through an unguessable event ID in the URL.

## 3. Architecture

```
Browser (React + Vite, SVG hall)  -- hosted on Amplify
   |
   v  HTTPS
API Gateway (HTTP API, CORS on)
   |-- POST /events/{id}/rules/parse  --> Lambda: parser (Strands Agents + Bedrock)
   |-- POST /events/{id}/solve        --> Lambda: solver (container image, OR-Tools CP-SAT)
   |-- POST /events/{id}/rsvp         --> Lambda: solver (adds party, re-solves)
   |-- GET  /events/{id}              --> Lambda: api (reads state)
   |-- POST /events/{id}/reset        --> Lambda: api (reseeds demo data)
   v
DynamoDB (single table): hall, parties, rules, plans
```

**Why this shape**

- **Parse and solve are separate routes.** The host must confirm the chips before anything is solved, and a re-solve should not re-run the LLM.
- **Two Lambdas, three code paths.** A zip Lambda for parser and CRUD (small and fast to deploy). A container-image Lambda for the solver, because OR-Tools ships compiled binaries.
- **Step Functions is optional.** The first version runs strict solve then relax fallback inside the solver Lambda and returns the path taken in the response. If time allows, move that into an Express workflow behind the same route. Verify before relying on a direct HTTP API to `StartSyncExecution` integration. If it is not supported, use a thin Lambda that starts the execution.

**AWS services used:** Amplify Hosting, API Gateway, Lambda, DynamoDB, Amazon Bedrock (via Strands Agents, the AWS open-source agent SDK), ECR (for the solver image, created by SAM), CloudWatch (logs for the video). Add Step Functions if you reach the stretch.

## 4. Data model (DynamoDB, single table, on-demand)

Table `seating`, partition key `PK`, sort key `SK`.

| PK | SK | Contents |
| --- | --- | --- |
| `EVENT#<id>` | `META` | name, date, current plan version, created time |
| `EVENT#<id>` | `HALL` | tables list, heaters, entrances, dimensions |
| `EVENT#<id>` | `PARTY#<pid>` | name, size, wheelchair count, tags (elder, infant, vip), side (bride or groom), joined\_late flag |
| `EVENT#<id>` | `RULE#<rid>` | structured constraint JSON, original text, status (confirmed or pending), weight |
| `EVENT#<id>` | `PLAN#<nnnn>` | assignment map `{party_id: table_id}`, score, solver status, solve ms, moved list |

**Notes**

- One `Query` on `PK = EVENT#<id>` loads everything the solver needs.
- A plan for about 110 parties is tiny, so a full snapshot per version is fine and makes diffs trivial.
- Table `Hall.tables[]` stores: `id`, `x`, `y`, `capacity`, `accessible` (bool, near aisle), and computed `comfort` (0 to 100).

## 5. Constraint schema (build this first)

Everything depends on this schema, so write it as Pydantic models and unit-test it before anything else.

```python
class Constraint(BaseModel):
    id: str
    kind: Literal["separate", "together", "min_comfort", "max_comfort",
                  "needs_accessible", "prefer_near_heater"]
    parties: list[str]          # real party_ids, validated against the roster
    strength: Literal["hard", "soft"]
    weight: int = 10            # used when soft, also used for relaxation priority
    source_text: str            # what the host typed
```

| Kind | Example text | Meaning |
| --- | --- | --- |
| `separate` | “Verma uncle and Sharma uncle apart” | not at the same table |
| `together` | “Seat the cousins together” | same table (hard) or adjacent/same table (soft) |
| `min_comfort` | “Dadi away from the draught” | table comfort must be at least a threshold |
| `needs_accessible` | “2 wheelchair spots near the aisle” | placed at accessible tables |
| `prefer_near_heater` | “Elders near the heater” | reward comfort, weighted |

**Validation rules the parser output must pass before it reaches the solver**

- Every party ID exists in the roster.
- Rules naming two parties that are the same party are rejected with a clear error.
- If a name matches more than one party (two Sharmas), the parser returns a clarifying question, not a guess.
- Hard rules must reference at least one party. No free-floating rules.

## 6. Solver design

### 6.1 Pre-checks (plain Python, before CP-SAT)

These give instant, readable errors and cost a few lines each:

- Total seats vs. total guests (plus clearance for wheelchairs).
- Wheelchair users vs. accessible seat capacity.
- Any party larger than the largest table.
- Same-party conflicts in `separate` rules.

### 6.2 Model (OR-Tools CP-SAT)

**Variables:** `x[p,t]` is a boolean, 1 if party `p` sits at table `t`. With about 110 parties and 40 to 50 tables, that is about 5,000 booleans.

**Hard constraints**

- Each party at exactly one table: `sum_t x[p,t] == 1`.
- Capacity with wheelchair clearance: `sum_p (size_p + clearance_p) * x[p,t] <= cap_t`, where `clearance_p` is extra seat-equivalents per wheelchair user (start with 1).
- Separate: for each table, `x[a,t] + x[b,t] <= 1`.
- Accessible: parties with wheelchairs can only use tables where `accessible` is true.
- Min comfort: a party with a comfort floor can only use tables above that value.
- Together (hard): for each table, `x[a,t] == x[b,t]`.

**Soft preferences and objective (all integers, because CP-SAT is integer-only)**

- Comfort reward: `sum x[p,t] * priority_p * comfort_t`, where priority is higher for elders and infants than for friend groups.
- Soft together: an auxiliary boolean `y_ab` that may only be 1 if both parties share a table, rewarded by its weight.
- Stability bonus: `W_anchor * x[p, prev_table_p]` for each existing party.

**Solver parameters:** `max_time_in_seconds = 5`, `num_workers` set explicitly (2 is a safe start at 3008 MB Lambda memory, since Lambda gives about one vCPU per 1,769 MB). Report status (OPTIMAL or FEASIBLE) and the gap. Do not claim “provably optimal” in the video unless the status says so.

### 6.3 Warmth field (powers the heater drag)

Compute an integer comfort per table:

`comfort_t = clamp(50 + sum_h K_heat / (d(t,h)^2 + 1) - sum_e K_cold / (d(t,e)^2 + 1), 0, 100)`

where `h` are heaters, `e` are open entrances, `d` is Euclidean distance. Tune `K_heat` and `K_cold` on the seed hall until the warm and cold zones look obvious in the SVG. This is pure Python, runs in the browser too for instant colour feedback while dragging, and the server recomputes it for the real solve.

### 6.4 Late RSVP and minimal disruption

- Previous plan goes in as `AddHint`, which warm-starts the search.
- The stability bonus rewards keeping each existing party at its table.
- The new party is a new row of variables with no anchor.
- Output a diff: for each moved party, from-table, to-table, and size.

### 6.5 Chaos Cap

Count movement in **guests**, not parties, because moving a party of 2 is not the same as moving a party of 10:

```python
moved = sum(p.size * (1 - x[p.id, prev[p.id]]) for p in existing)
model.Add(moved <= K_guests)
```

Slider values: 0, 10, 20, 50, unlimited. `K = 0` is infeasible whenever a newcomer does not fit in existing gaps, so the solver must detect this and report “no room without moving someone” instead of failing silently.

### 6.6 Interaction between heater drag and stability

Moving a heater changes comfort, but a strong anchor makes the solver refuse to react. When the heater moves, lower `W_anchor` and let the Chaos Cap bound the reshuffle. In the video: “the room responds, but only as much as the host allows.”

### 6.7 Infeasible rules: relax and explain

1. **Stage 1 (strict):** all user rules hard. If feasible, done.
2. **Stage 2 (relax):** give each user rule an enforcement boolean (`OnlyEnforceIf`), and minimise total weighted violations. Hard physical limits (capacity) are never relaxed.
3. **Report:** list the violated rules by name and why they clash, for example “Rules 3 and 7 could not both be met”. Do not extract a formal UNSAT core, because weighted slack already gives the user-facing answer.
4. Report the path (strict or relax) in the response for the trace drawer.

## 7. Rule parser (Strands Agents on Bedrock)

**Job:** convert free text into a list of validated `Constraint` objects. It never assigns seats.

**Design**

- One Strands `Agent` with a system prompt that describes the schema and the rule kinds.
- One tool, `lookup_guest_parties(name_or_relation)`, that searches the roster and returns matching party IDs with a short label.
- Structured output validated by Pydantic. On a validation error, retry once with the error message, then return a readable failure.
- Clarification path: if the tool returns multiple matches, the agent returns a `clarify` response with the options, and the UI shows tappable choices.

**Model choice:** set `model_id` explicitly. Start by trying an Amazon Nova model, which supports tool use through the Converse API and avoids third-party access forms. Switch to a Claude model only if Nova’s parsing quality is poor on your Hinglish samples. Cross-region inference profiles may be required, so check which model IDs work in your region.

**IAM:** the parser role needs `bedrock:InvokeModel` and `bedrock:InvokeModelWithResponseStream` for the chosen model ARN. (`ConverseStream` is not an IAM action name.)

**Fallback for the demo:** a hardcoded dictionary of the exact demo sentences that maps to prebuilt constraints, used only if the live call fails during recording. Be honest in the video about what is live.

**Test set:** write 15 sentences in English and Hinglish with expected outputs, including three ambiguous ones, and run them as a script before any UI work.

## 8. API contract

All bodies are JSON. All routes return `{ok, data, error, trace}`.

| Route | Request | Response |
| --- | --- | --- |
| `GET /events/{id}` | none | hall, parties, confirmed rules, current plan |
| `POST /events/{id}/rules/parse` | `{text}` | `{constraints[], clarifications[]}` (nothing saved yet) |
| `POST /events/{id}/rules/confirm` | `{constraints[]}` | saved rules |
| `POST /events/{id}/solve` | `{chaos_cap?, heaters?}` | new plan, diff vs previous, score, status |
| `POST /events/{id}/rsvp` | `{name, size, wheelchair, tags, side, chaos_cap?}` | new plan and diff |
| `POST /events/{id}/reset` | none | reseeded demo state |

**`trace` object (feeds the drawer):** `path` (strict or relax), `solver_status`, `solve_ms`, `gap`, `plan_version`, `lambda_request_id`, `parsed_json` (for parse calls), `violated_rules[]`.

**CORS:** enable on the HTTP API for the Amplify domain. Set it up on day one, because it is a common reason the first browser call fails.

## 9. Frontend (React, Vite, plain SVG)

**Layout:** left panel (rules), centre (hall), right panel (details and change log). Trace drawer slides in from the bottom.

**Hall view**

- Tables as SVG circles, size by capacity, fill by comfort (amber for warm, ivory neutral, blue for cold).
- Ring around each table shows seats filled.
- Wheelchair badge on accessible tables with a wheelchair user.
- Heaters and entrances are draggable icons. On drag end, call `/solve` with the new positions. During drag, recolour tables locally with the same comfort formula for instant feedback.
- Click a table to list its parties, sizes, and tags.
- After a re-solve, animate only tables that changed and pulse moved parties in the right panel.

**Rule composer**

- Textarea with three clickable example rules. On submit, show chips such as “Separate: Verma family and Sharma family”.
- Chips are editable (remove, change strength, change weight). Nothing is solved until “Confirm rules”.
- Clarification questions appear as buttons.

**Controls:** Solve, “Simulate late RSVP (+6 guests)”, Chaos Cap slider (0, 10, 20, 50, unlimited), Reset demo.

**Change log:** plain sentences such as “Moved College Friends from T04 to T19 to fit Gupta Family (+6) in the warm zone.” Generate these with templates from the diff (no LLM) so they are always correct.

**Empty and error states:** loading spinner during solve, readable error when infeasible, and a visible “relaxed” badge when the fallback path ran.

**Usability check (a judging criterion):** ask one person outside the project to do the late RSVP flow without help. Fix whatever confuses them.

## 10. Seed data

Write a generator script, not a hand-made file, so you can reset and tweak.

- About 390 guests in about 110 parties, with Indian family names and tags (elders about 15%, infants a few, wheelchair users 3, VIP families 4).
- Hall of 40 tables (mostly 10 seats, a few 8 and 12), two heaters, one open entrance, an aisle with 6 accessible tables.
- Deliberate “problem” families: Verma and Sharma (feud), Dadi in the Gupta family (needs warmth, wheelchair), two families who want the same warm tables.
- Seed rules covering every constraint kind.
- Fix the random seed so the video is reproducible.
- Real numbers for the Chaos Cap story must come from this seed. Run the solver at K = 0, 10, 20, 50, unlimited and record the comfort score at each before writing the script.

## 11. Infrastructure and deployment

**AWS setup (Friday night)**

1. Create the account and complete the guided credit tasks. Do the Budgets task first for alerts.
2. Pick one region and use it everywhere. Test one Bedrock `converse` call with your chosen model.
3. Install AWS CLI, SAM CLI, Docker, Python 3.12, Node 20+. Configure credentials.

**SAM template**

- DynamoDB table (on-demand).
- HTTP API with CORS.
- Parser and API functions (zip, Python 3.12).
- Solver function (`PackageType: Image`, Python 3.12 base, OR-Tools in the image), about 3008 MB memory, 30 s timeout.
- IAM: DynamoDB access for all functions, Bedrock invoke for the parser only.
- Outputs: API URL.

**Frontend:** `npm run build`, then deploy to Amplify Hosting by manual zip upload (fastest for one person). Put the API URL in an environment variable at build time.

**Cold starts:** a container Lambda with OR-Tools can take several seconds on first call. Ping `/solve` a minute before recording, and keep the first request out of the video.

**Local-first workflow:** the solver and parser logic are pure Python modules with a CLI and unit tests. About 70% of the project should work with no AWS. Deploy early (Saturday midday) so deployment problems surface while you still have time.

## 12. Testing

**Solver unit tests**

- Hard constraints are never violated on the seed (checker function runs on every plan).
- Separate, together, accessible, and capacity cases on tiny hand-made halls.
- Late RSVP moves no more than the Chaos Cap, and K = 0 reports no-room correctly.
- Infeasible inputs trigger the relax path and name the right rules.
- Determinism: same input and seed produce the same plan.

**Parser tests:** the 15-sentence set, plus a roster with duplicate surnames.

**End-to-end smoke test (script):** reset, parse, confirm, solve, RSVP, check the diff. Run it against the deployed API before every recording session.

## 13. Timeline (solo, about 2 days)

**Friday night (2 to 3 h)**

- AWS account, credits, region, Bedrock smoke test.
- Repo, SAM skeleton, seed generator.
- Pydantic schema and solver v1 CLI with hard constraints only.

**Saturday morning**

- Comfort field, soft objective, anchor, Chaos Cap, relax path.
- Solver unit tests green.
- Strands parser with roster tool, validation, and the 15-sentence test set.

**Saturday afternoon**

- Build the container image, deploy SAM, test every route with curl.
- DynamoDB reads and writes, versioned plans, diff generation.

**Saturday evening**

- Frontend: hall SVG, rule composer with chips, solve, late RSVP, change log.
- Deploy to Amplify, confirm CORS works from the live domain.

**Sunday morning**

- Heater drag, Chaos Cap slider, trace drawer, demo buttons.
- Outside-person usability test and fixes.
- Stretch work only if everything above is stable.

**Sunday midday: feature freeze.** Compute the Chaos Cap numbers, warm the Lambda, write the final script.

**Sunday afternoon:** record, retake, edit, upload, submit. Leave at least three hours of buffer before the deadline.

**Cut order if behind:** Step Functions, then version history, then the negotiator, then the trace drawer extras, then the Chaos Cap slider (keep the heater drag and late RSVP, which carry the demo).

## 14. Demo video script (3:00)

| Time | Show | Say |
| --- | --- | --- |
| 0:00 to 0:25 | Photo or slide of a draughty hall, the host’s rule list | Who it is for: a host with 400 guests, two feuding uncles, and one warm corner |
| 0:25 to 1:00 | Type rules in Hinglish, show chips, confirm | The AI only translates. Nothing is solved until the host confirms |
| 1:00 to 1:30 | Solve, then hall view with warm and cold tables | Constraints respected, elders in warm zones |
| 1:30 to 2:10 | Late RSVP (+6 guests), diff highlights, Chaos Cap slider showing real numbers | Minimal disruption, and the host controls how much moves |
| 2:10 to 2:25 | Drag the heater, plan adapts | The room reacts to the real world |
| 2:25 to 2:50 | Trace drawer plus DynamoDB items and CloudWatch log | Where AWS fits: Amplify, API Gateway, Lambda, Bedrock via Strands Agents, DynamoDB |
| 2:50 to 3:00 | Live link on screen | How to try it |

**Recording rules:** pre-seed everything, use the demo buttons instead of typing long text, avoid showing the first cold-start request, record in short clips and stitch.

## 15. Submission checklist

- [ ] Live Amplify link opens in a private window and the demo reset works.
- [ ] Video under 3 minutes, shows the problem, the working flow, and AWS.
- [ ] AWS usage is explicit (services named on screen).
- [ ] README with architecture diagram, how to run locally, and what is live vs. seeded.
- [ ] Cost alarm set, and no secrets in the repo.
- [ ] Submission form filled in before the deadline, with a buffer.

## 16. Risks and mitigations

| Risk | Mitigation |
| --- | --- |
| Parser misreads a rule | Chips, schema validation, clarify path, fallback dictionary for the demo |
| Solver is slow or times out | 5 s limit, report best found, tune weights, reduce soft terms |
| Container Lambda cold start | Warm before recording, keep memory at 3008 MB |
| Rules are infeasible | Pre-checks, relax stage, named violated rules |
| Bedrock model access delays | Test tonight, have a second model ID ready |
| CORS or deployment issues | Deploy and test from the live domain on Saturday, not Sunday |
| Scope creep | Freeze features on Sunday midday and follow the cut order above |

## 17. How this maps to the judging criteria

- **Idea and impact:** a real family problem with a clear person and moment.
- **Built on AWS:** Amplify, API Gateway, Lambda, DynamoDB, Bedrock through Strands Agents, shown live in the trace and console.
- **Design and usability:** confirm-before-solve chips, colour-coded hall, plain-language change log.
- **Execution:** one flow that runs end to end on a live link, tested with a smoke script.
- **Demo video:** scripted around one hard moment, with AWS shown on screen.
