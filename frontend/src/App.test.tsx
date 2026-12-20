import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import App from "@/App";
import { latePartyEligibleForCleanup } from "@/hooks/useEventFlow";
import { ApiClientError } from "@/api/client";
import type {
  EventResponse,
  EventSnapshot,
  Plan,
  PlanDiff,
  PlanMetrics,
} from "@/types/contracts";
import {
  TEST_ASSIGNMENTS,
  TEST_CONSTRAINTS,
  TEST_LATE_PARTY,
  TEST_PARTIES,
  makeEventResponse,
  makeEventSnapshot,
  makeJob,
  makePlan,
} from "@/test/fixtures";

const api = vi.hoisted(() => ({
  getEvent: vi.fn(),
  resetEvent: vi.fn(),
  startSolve: vi.fn(),
  getJob: vi.fn(),
  getCurrentPlan: vi.fn(),
  updateConstraints: vi.fn(),
  addLateRsvp: vi.fn(),
  addParty: vi.fn(),
  importParties: vi.fn(),
  deleteParty: vi.fn(),
  acceptPlan: vi.fn(),
  discardPlan: vi.fn(),
}));

vi.mock("@/api/client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/api/client")>();
  return { ...actual, seatingApi: api };
});

vi.mock("@/venue/scene.js", () => ({
  createVenue: () => {
    throw new Error("WebGL is unavailable in tests");
  },
}));

beforeEach(() => {
  vi.resetAllMocks();
});

describe("App event flow", () => {
  it("generates a verified plan, falls back to the 2D floorplan, and explores tables and rules", async () => {
    const preview = makeEventResponse({ withPlan: false });
    const verified = makeEventResponse();
    api.getEvent.mockResolvedValueOnce(preview).mockResolvedValueOnce(verified);
    api.startSolve.mockResolvedValue({ jobId: "job-42" });
    api.getJob.mockResolvedValue({ job: makeJob("SUCCEEDED"), plan: verified.active_plan, diff: null });
    const user = userEvent.setup();

    render(<App />);

    expect(await screen.findByTestId("empty-plan")).toBeInTheDocument();
    expect(screen.getByText(/Aarav & Meera's Winter Shaadi/)).toBeInTheDocument();

    await user.click(screen.getByTestId("generate-plan"));

    await waitFor(() =>
      expect(api.startSolve).toHaveBeenCalledWith({ chaosCap: null }, expect.anything()),
    );
    expect(api.getJob).toHaveBeenCalledWith("job-42", expect.anything());
    await screen.findByText("Verified plan v2 is active and saved.");
    await waitFor(() => expect(screen.queryByTestId("empty-plan")).not.toBeInTheDocument());

    await screen.findByTestId("floorplan-svg");
    expect(screen.getByText("Showing the 2D floorplan because 3D could not start.")).toBeInTheDocument();

    fireEvent.click(screen.getByTestId("table-T02"));
    const inspector = screen.getByTestId("table-inspector");
    expect(within(inspector).getByRole("heading", { name: "Table 02" })).toBeInTheDocument();
    expect(within(inspector).getByText("Meera's Family")).toBeInTheDocument();
    expect(inspector).toHaveTextContent("3 / 10 guests seated");
    expect(within(inspector).getByText(/Locked party assignment/)).toBeInTheDocument();

    fireEvent.click(screen.getByTestId("rule-C001"));
    expect(screen.getByTestId("rule-card-C001").querySelector(".rule-check")).not.toBeNull();
    expect(screen.getByTestId("rule-card-C002").querySelector(".rule-check")).not.toBeNull();
    expect(screen.getByTestId("rule-card-C001").querySelector(".rule-icon svg")).not.toBeNull();

    expect(screen.getByText("Keep the two families apart: 2 tables")).toBeInTheDocument();
    expect(document.querySelectorAll(".fp-rule-ring")).toHaveLength(2);
  });

  it("renders the original lotus emblem, Lucide tabs with count pills, and centered empty states", async () => {
    api.getEvent.mockResolvedValue(makeBlankResponse());
    const user = userEvent.setup();
    const { container } = render(<App />);
    await screen.findByTestId("blank-wedding-empty");

    const emblem = container.querySelector(".brand-mark svg");
    expect(emblem).not.toBeNull();
    expect(emblem).toHaveAttribute("viewBox", "0 0 24 24");
    expect(emblem).toHaveAttribute("width", "18");
    expect(emblem).toHaveAttribute("height", "18");
    expect(emblem).toHaveAttribute("stroke", "currentColor");
    expect(emblem?.querySelectorAll("path")).toHaveLength(6);
    expect(screen.getByText("A place for everyone.")).toBeInTheDocument();
    expect(container.querySelector(".brand-meta")).toHaveTextContent(
      /^\d+ Tables · \d+ Seats$/,
    );

    const rulesTab = screen.getByRole("tab", { name: /Rules/ });
    const guestsTab = screen.getByRole("tab", { name: /Guests/ });
    expect(rulesTab.querySelector(".lucide-sliders-horizontal")).not.toBeNull();
    expect(guestsTab.querySelector(".lucide-users")).not.toBeNull();
    expect(rulesTab.querySelector(".tab-count")).toHaveTextContent("0");
    expect(guestsTab.querySelector(".tab-count")).toHaveTextContent("0");

    const rulesEmpty = screen.getByTestId("rules-empty-state");
    expect(within(rulesEmpty).getByText("No rules yet. Add a typed rule to guide the next solve.")).toBeInTheDocument();
    expect(rulesEmpty.querySelector("svg.lucide-sparkles")).not.toBeNull();
    await user.click(screen.getByTestId("empty-add-rule"));
    expect(screen.getByRole("dialog", { name: "Add a rule" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Close dialog" }));

    await user.click(guestsTab);
    const guestsEmpty = screen.getByTestId("guests-empty-state");
    expect(within(guestsEmpty).getByText("No families yet. Add a family or import a CSV to begin.")).toBeInTheDocument();
    expect(guestsEmpty.querySelector("svg.lucide-users")).not.toBeNull();
    await user.click(screen.getByTestId("empty-add-family"));
    expect(screen.getByRole("dialog", { name: "Add a family" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Close dialog" }));
  });

  it("opens the reset popover, dismisses it, resets blank, and restores the sample", async () => {
    api.getEvent.mockResolvedValue(makeEventResponse());
    api.resetEvent
      .mockResolvedValueOnce(makeBlankResponse())
      .mockResolvedValueOnce(makeEventResponse({ withPlan: false }));
    const user = userEvent.setup();

    render(<App />);

    await screen.findByTestId("floorplan-svg");
    await user.selectOptions(screen.getByTestId("chaos-cap-select"), "0");
    expect(screen.getByTestId("chaos-cap-select")).toHaveValue("0");
    await user.click(screen.getByTestId("reset-menu-trigger"));

    const menu = screen.getByRole("menu", { name: "Reset event options" });
    expect(within(menu).getByRole("menuitem", { name: /Start Blank Wedding \(0 guests\)/ })).toBeInTheDocument();
    expect(within(menu).getByRole("menuitem", { name: /Load 390-Guest Sample \(Unseated\)/ })).toBeInTheDocument();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();

    await user.keyboard("{Escape}");
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
    expect(api.resetEvent).not.toHaveBeenCalled();

    await user.click(screen.getByTestId("reset-menu-trigger"));
    await user.click(screen.getByTestId("reset-blank-option"));
    await waitFor(() => expect(api.resetEvent).toHaveBeenCalledWith("blank", expect.anything()));
    await screen.findByText("Started a blank wedding — add families to begin");
    expect(await screen.findByTestId("blank-wedding-empty")).toBeInTheDocument();
    expect(screen.getByTestId("generate-plan")).toBeDisabled();
    expect(screen.getByTestId("chaos-cap-select")).toHaveValue("20");
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();

    await user.click(screen.getByTestId("blank-load-sample"));
    await waitFor(() => expect(api.resetEvent).toHaveBeenCalledWith("sample", expect.anything()));
    await screen.findByText("Loaded 390-guest winter wedding sample (unseated)");
    expect(await screen.findByTestId("empty-plan")).toBeInTheDocument();
    expect(screen.queryByTestId("blank-wedding-empty")).not.toBeInTheDocument();
  });

  it("shows the blank guest state, adds and deletes a family, and disables Keep Apart until two families exist", async () => {
    const blank = makeBlankResponse();
    const withFamily: EventResponse = {
      ...blank,
      meta: { event_version: 5, active_plan_version: null, latest_plan_version: 0 },
      event: makeEventSnapshot({
        event_version: 5,
        parties: [makeFamilyParty("P001", "Verma Family", 5)],
        constraints: [],
      }),
    };
    api.getEvent.mockResolvedValue(blank);
    api.addParty.mockResolvedValue(withFamily);
    api.deleteParty.mockResolvedValue({ ...blank, meta: { event_version: 6, active_plan_version: null, latest_plan_version: 0 }, event: makeEventSnapshot({ event_version: 6, parties: [], constraints: [] }) });
    const user = userEvent.setup();

    render(<App />);
    await screen.findByTestId("blank-wedding-empty");
    const seatedStat = screen.getByText("Seated").closest(".summary-stat");
    expect(seatedStat).toHaveTextContent("0 / 32");

    await user.click(screen.getByTestId("add-rule"));
    expect(screen.getByTestId("keep-apart-unavailable")).toHaveTextContent("fewer than 2 families");
    expect(screen.getByTestId("save-constraint")).toBeDisabled();
    await user.click(screen.getByRole("button", { name: "Close dialog" }));

    await user.click(screen.getByTestId("blank-add-first-family"));
    const dialog = screen.getByRole("dialog", { name: "Add a family" });
    await user.type(within(dialog).getByTestId("family-name"), "Verma Family");
    await user.clear(within(dialog).getByTestId("family-size"));
    await user.type(within(dialog).getByTestId("family-size"), "5");
    await user.selectOptions(within(dialog).getByTestId("family-wheelchair"), "1");
    await user.click(within(dialog).getByTestId("family-elderly"));
    await user.click(within(dialog).getByTestId("add-family-submit"));

    await waitFor(() =>
      expect(api.addParty).toHaveBeenCalledWith(
        {
          name: "Verma Family",
          size: 5,
          wheelchair_count: 1,
          elderly: true,
          draught_sensitive: false,
          infant: false,
        },
        expect.anything(),
      ),
    );
    await screen.findByText("Added Verma Family (5 guests) to the guest list.");
    expect(screen.getByTestId("flow-notice").closest(".flow-banner-layer")).not.toBeNull();
    expect(screen.queryByTestId("blank-wedding-empty")).not.toBeInTheDocument();
    expect(await screen.findByTestId("empty-plan")).toBeInTheDocument();

    await user.click(screen.getByRole("tab", { name: /Guests/ }));
    expect(screen.getByTestId("guest-P001")).toHaveTextContent("Verma Family");
    await user.click(screen.getByTestId("delete-party-P001"));
    await waitFor(() => expect(api.deleteParty).toHaveBeenCalledWith("P001", expect.anything()));
    await screen.findByText("Removed Verma Family from the guest list.");
    expect(await screen.findByTestId("blank-wedding-empty")).toBeInTheDocument();
  });

  it("imports a CSV from the blank state in append mode after showing the preview", async () => {
    const blank = makeBlankResponse();
    const parties = [
      { name: "Iyer Family", size: 3, wheelchair_count: 0, elderly: false, draught_sensitive: false, infant: false },
      { name: "Bose Family", size: 2, wheelchair_count: 0, elderly: false, draught_sensitive: false, infant: true },
    ];
    const imported: EventResponse = {
      ...blank,
      meta: { event_version: 5, active_plan_version: null, latest_plan_version: 0 },
      event: makeEventSnapshot({
        event_version: 5,
        parties: [
          makeFamilyParty("P001", "Iyer Family", 3),
          makeFamilyParty("P002", "Bose Family", 2),
        ],
        constraints: [],
      }),
    };
    api.getEvent.mockResolvedValue(blank);
    api.importParties.mockResolvedValue(imported);
    const user = userEvent.setup();

    render(<App />);
    await screen.findByTestId("blank-wedding-empty");
    await user.click(screen.getByTestId("blank-import-csv"));
    const dialog = screen.getByRole("dialog", { name: "Import families" });
    expect(within(dialog).getByTestId("import-csv-submit")).toBeDisabled();

    const csv = [
      "party_name,size,wheelchair_count,elderly,draught_sensitive,infant",
      "\"Iyer Family\",3,0,false,false,false",
      "Bose Family,2,0,false,false,true",
    ].join("\n");
    const file = new File([csv], "families.csv", { type: "text/csv" });
    Object.defineProperty(file, "text", { value: async () => csv });
    await user.upload(within(dialog).getByTestId("import-csv-input"), file);

    expect(await within(dialog).findByTestId("csv-preview")).toHaveTextContent("2 families · 5 guests");
    await user.click(within(dialog).getByTestId("import-mode-append"));
    await user.click(within(dialog).getByTestId("import-csv-submit"));
    await waitFor(() =>
      expect(api.importParties).toHaveBeenCalledWith({ mode: "append", parties }, expect.anything()),
    );
    await screen.findByText("Imported 2 families (5 guests).");
    expect(await screen.findByTestId("empty-plan")).toBeInTheDocument();
  });

  it("surfaces an infeasible job and keeps the generate action available", async () => {
    api.getEvent.mockResolvedValue(makeEventResponse({ withPlan: false }));
    api.startSolve.mockResolvedValue({ jobId: "job-99" });
    api.getJob.mockResolvedValue({ job: makeJob("INFEASIBLE"), plan: null, diff: null });
    const user = userEvent.setup();

    render(<App />);
    await user.click(await screen.findByTestId("generate-plan"));

    const error = await screen.findByTestId("flow-error");
    expect(error).toHaveTextContent(
      "No table can seat this party together under the current hard rules. Try a smaller party or adjust the constraints.",
    );
    expect(screen.getByTestId("empty-plan")).toBeInTheDocument();
    expect(screen.getByTestId("generate-plan")).toBeEnabled();
  });

  it("searches the guest roster and jumps to a guest's table", async () => {
    api.getEvent.mockResolvedValue(makeEventResponse());
    const user = userEvent.setup();

    render(<App />);
    await screen.findByTestId("floorplan-svg");

    await user.click(screen.getByRole("tab", { name: /Guests/ }));
    const search = screen.getByTestId("guest-search");
    await user.type(search, "Meera");

    expect(screen.getByTestId("guest-P02")).toBeInTheDocument();
    expect(screen.queryByTestId("guest-P01")).not.toBeInTheDocument();

    await user.clear(search);
    expect(screen.getByTestId("guest-P03")).toBeDisabled();
    await user.type(search, "Meera");

    await user.click(screen.getByTestId("guest-P02"));
    expect(
      within(screen.getByTestId("table-inspector")).getByRole("heading", { name: "Table 02" }),
    ).toBeInTheDocument();
  });

  it("collapses the right inspector into a rail and auto-expands for a rule or table selection", async () => {
    api.getEvent.mockResolvedValue(makeEventResponse());
    const user = userEvent.setup();

    render(<App />);
    await screen.findByTestId("floorplan-svg");
    expect(screen.getByTestId("table-inspector")).toBeInTheDocument();

    await user.click(screen.getByTestId("collapse-inspector"));
    expect(screen.queryByTestId("table-inspector")).not.toBeInTheDocument();
    expect(screen.getByTestId("expand-inspector")).toHaveAttribute("aria-expanded", "false");
    expect(screen.getByTestId("workspace")).toHaveClass("inspector-collapsed");

    await user.click(screen.getByTestId("rule-C001"));
    expect(screen.getByTestId("table-inspector")).toBeInTheDocument();
    expect(screen.getByTestId("workspace")).not.toHaveClass("inspector-collapsed");

    await user.click(screen.getByTestId("collapse-inspector"));
    await user.click(screen.getByTestId("table-T02"));
    expect(
      within(screen.getByTestId("table-inspector")).getByRole("heading", { name: "Table 02" }),
    ).toBeInTheDocument();
    expect(screen.getByTestId("workspace")).not.toHaveClass("inspector-collapsed");
  });
});


const CANDIDATE_ASSIGNMENTS: Record<string, string> = {
  P01: "T01",
  P02: "T03",
  P03: "T02",
  P111: "T03",
};

const CANDIDATE_METRICS: PlanMetrics = {
  attendee_count: 15,
  seated_guest_count: 15,
  average_comfort: 68.4,
  priority_weighted_comfort: 73.2,
  minimum_party_comfort: 35,
  moved_existing_guests: 3,
  moved_existing_parties: 1,
  solver_time_ms: 1450,
};

const CANDIDATE_DIFF: PlanDiff = {
  has_previous: true,
  added_parties: [
    { party_id: "P111", name: "Gupta Late Family", size: 6, table_id: "T03" },
  ],
  moved_parties: [
    { party_id: "P02", name: "Meera's Family", size: 3, from_table: "T02", to_table: "T03" },
  ],
  removed_party_ids: [],
  unchanged_existing_parties: 1,
  moved_existing_parties: 1,
  moved_existing_guests: 3,
  added_guests: 6,
  unchanged_existing_guests: 4,
  affected_tables: ["T02", "T03"],
};

function lateEventSnapshot(): EventSnapshot {
  return makeEventSnapshot({
    event_version: 4,
    parties: [
      ...TEST_PARTIES.map((party) => ({ ...party, tags: [...party.tags] })),
      { ...TEST_LATE_PARTY, tags: [...TEST_LATE_PARTY.tags] },
    ],
  });
}

function makeLateResponse(): EventResponse {
  const base = makeEventResponse();
  return {
    meta: { event_version: 4, active_plan_version: 2, latest_plan_version: 2 },
    event: lateEventSnapshot(),
    active_plan: base.active_plan,
    candidate_plan: null,
    late_party: { ...TEST_LATE_PARTY, tags: [...TEST_LATE_PARTY.tags] },
  };
}

function makeCandidate(): Plan {
  return {
    ...makePlan(CANDIDATE_ASSIGNMENTS, 3, 4),
    status: "CANDIDATE",
    base_plan_version: 2,
    metrics: CANDIDATE_METRICS,
  };
}

function makeCandidateResponse(): EventResponse {
  const late = makeLateResponse();
  return {
    ...late,
    meta: { event_version: 4, active_plan_version: 2, latest_plan_version: 3 },
    candidate_plan: makeCandidate(),
  };
}

describe("Phase 5 late RSVP, Chaos Cap and candidate review", () => {
  it("adds a late RSVP, reviews 3D/2D diff data, and accepts the candidate", async () => {
    const baseline = makeEventResponse();
    const late = makeLateResponse();
    const candidate = makeCandidate();
    const withCandidate = makeCandidateResponse();
    api.getEvent.mockResolvedValueOnce(baseline).mockResolvedValueOnce(withCandidate);
    api.addLateRsvp.mockResolvedValue(late);
    api.startSolve.mockResolvedValue({ jobId: "job-late" });
    api.getJob.mockResolvedValue({
      job: {
        ...makeJob("SUCCEEDED"),
        job_id: "job-late",
        event_version: 4,
        base_plan_version: 2,
        chaos_cap: 20,
        plan_version: 3,
      },
      plan: candidate,
      diff: CANDIDATE_DIFF,
    });
    api.acceptPlan.mockResolvedValue({
      plan: { ...candidate, status: "ACTIVE" },
      diff: CANDIDATE_DIFF,
      event: late.event,
    });
    const user = userEvent.setup();

    render(<App />);
    await screen.findByTestId("floorplan-svg");

    expect(screen.getByTestId("add-late-rsvp")).toHaveTextContent("Add Late RSVP (+6)");
    await user.click(screen.getByTestId("collapse-inspector"));
    expect(screen.getByTestId("expand-inspector")).toBeInTheDocument();
    await user.click(screen.getByTestId("add-late-rsvp"));

    await waitFor(() => expect(api.addLateRsvp).toHaveBeenCalledTimes(1));
    await waitFor(() =>
      expect(api.startSolve).toHaveBeenCalledWith({ chaosCap: 20 }, expect.anything()),
    );

    const review = await screen.findByTestId("candidate-review");
    expect(screen.queryByTestId("expand-inspector")).not.toBeInTheDocument();
    expect(within(review).getByTestId("collapse-inspector")).toBeInTheDocument();
    expect(within(review).getByRole("heading", { name: "Gupta Late Family" })).toBeInTheDocument();
    expect(within(review).getByText("+6 late guests")).toBeInTheDocument();
    expect(within(review).getByTestId("cap-pill-20")).toHaveAttribute("aria-pressed", "true");
    expect(within(review).getByTestId("diff-added-P111")).toHaveTextContent("Gupta Late Family");
    expect(within(review).getByTestId("diff-moved-P02")).toHaveTextContent("Meera's Family");
    expect(within(review).getByTestId("diff-moved-P02")).toHaveTextContent("Table 02");
    expect(within(review).getByTestId("diff-moved-P02")).toHaveTextContent("Table 03");
    expect(within(review).getByTestId("candidate-metrics")).toHaveTextContent("68.4");
    expect(within(review).getByTestId("movement-progress")).toHaveTextContent("3");

    const floorplan = screen.getByTestId("floorplan-svg");
    expect(within(floorplan).getByTestId("diff-arc-P02")).toBeInTheDocument();
    expect(within(floorplan).getByTestId("table-T03")).toHaveClass("fp-diff-new");
    expect(within(floorplan).getByTestId("table-T02")).toHaveClass("fp-diff-moved");

    await user.click(screen.getByTestId("accept-candidate"));
    await waitFor(() =>
      expect(api.acceptPlan).toHaveBeenCalledWith(3, 4, expect.anything()),
    );
    await screen.findByText("Plan v3 is now active. 15 guests are seated.");
    expect(screen.queryByTestId("candidate-review")).not.toBeInTheDocument();
    expect(screen.getByTestId("add-late-rsvp")).toBeDisabled();
    expect(screen.getByText("Plan v3 verified")).toBeInTheDocument();
  });

  it("shows K=0 infeasibility with a one-click Try Cap 20 recovery without clearing the floorplan", async () => {
    const baseline = makeEventResponse();
    const late = makeLateResponse();
    const candidate = makeCandidate();
    const withCandidate = makeCandidateResponse();
    api.getEvent.mockResolvedValueOnce(baseline).mockResolvedValueOnce(withCandidate);
    api.addLateRsvp.mockResolvedValue(late);
    api.startSolve
      .mockResolvedValueOnce({ jobId: "job-zero" })
      .mockResolvedValueOnce({ jobId: "job-20" });
    api.getJob
      .mockResolvedValueOnce({
        job: {
          ...makeJob("INFEASIBLE"),
          job_id: "job-zero",
          event_version: 4,
          base_plan_version: 2,
          chaos_cap: 0,
          plan_version: null,
          error_code: "INFEASIBLE_WITH_CHAOS_CAP",
          error_message: "No plan fits within chaos cap 0",
        },
        plan: null,
        diff: null,
      })
      .mockResolvedValueOnce({
        job: {
          ...makeJob("SUCCEEDED"),
          job_id: "job-20",
          event_version: 4,
          base_plan_version: 2,
          chaos_cap: 20,
          plan_version: 3,
        },
        plan: candidate,
        diff: CANDIDATE_DIFF,
      });
    const user = userEvent.setup();

    render(<App />);
    await screen.findByTestId("floorplan-svg");
    expect(screen.getByTestId("table-T01")).toBeInTheDocument();

    fireEvent.change(screen.getByTestId("chaos-cap-select"), { target: { value: "0" } });
    await user.click(screen.getByTestId("add-late-rsvp"));

    await waitFor(() =>
      expect(api.startSolve).toHaveBeenNthCalledWith(1, { chaosCap: 0 }, expect.anything()),
    );
    const infeasible = await screen.findByTestId("candidate-infeasible");
    expect(infeasible).toHaveTextContent("No room without moving existing guests.");
    expect(infeasible).toHaveTextContent("Try Cap 20");
    // The active floorplan stays visible while reviewing an infeasible outcome.
    expect(screen.getByTestId("table-T01")).toBeInTheDocument();

    await user.click(screen.getByTestId("try-cap-20"));
    await waitFor(() =>
      expect(api.startSolve).toHaveBeenNthCalledWith(2, { chaosCap: 20 }, expect.anything()),
    );
    const review = await screen.findByTestId("candidate-review");
    expect(within(review).getByTestId("accept-candidate")).toBeEnabled();
    expect(within(review).getByTestId("cap-pill-20")).toHaveAttribute("aria-pressed", "true");
  });

  it("discards a feasible late-RSVP candidate, deletes the unassigned late family, and re-enables the late RSVP action", async () => {
    const baseline = makeEventResponse();
    const late = makeLateResponse();
    const candidate = makeCandidate();
    const withCandidate = makeCandidateResponse();
    const activePlan = baseline.active_plan;
    const afterDelete: EventResponse = {
      meta: { event_version: 5, active_plan_version: 2, latest_plan_version: 3 },
      event: makeEventSnapshot({ event_version: 5 }),
      active_plan: activePlan,
      candidate_plan: null,
      late_party: { ...TEST_LATE_PARTY, tags: [...TEST_LATE_PARTY.tags] },
    };
    api.getEvent
      .mockResolvedValueOnce(baseline)
      .mockResolvedValueOnce(withCandidate)
      .mockResolvedValueOnce(afterDelete);
    api.addLateRsvp.mockResolvedValue(late);
    api.startSolve.mockResolvedValue({ jobId: "job-late" });
    api.getJob.mockResolvedValue({
      job: {
        ...makeJob("SUCCEEDED"),
        job_id: "job-late",
        event_version: 4,
        base_plan_version: 2,
        chaos_cap: 20,
        plan_version: 3,
      },
      plan: candidate,
      diff: CANDIDATE_DIFF,
    });
    api.discardPlan.mockResolvedValue({
      plan: { ...candidate, status: "DISCARDED" },
      diff: CANDIDATE_DIFF,
      event: late.event,
    });
    api.deleteParty.mockResolvedValue(afterDelete);
    const user = userEvent.setup();

    render(<App />);
    await screen.findByTestId("floorplan-svg");
    await user.click(screen.getByTestId("add-late-rsvp"));
    const review = await screen.findByTestId("candidate-review");
    await user.click(within(review).getByTestId("discard-candidate"));

    await waitFor(() =>
      expect(api.discardPlan).toHaveBeenCalledWith(3, 4, expect.anything()),
    );
    await waitFor(() =>
      expect(api.deleteParty).toHaveBeenCalledWith("P111", expect.anything()),
    );
    await waitFor(() => expect(api.getEvent).toHaveBeenCalledTimes(3));
    await screen.findByText(
      "Candidate plan v3 discarded. Removed Gupta Late Family from the guest list. Your active plan is unchanged.",
    );
    expect(screen.queryByTestId("candidate-review")).not.toBeInTheDocument();
    expect(screen.getByTestId("add-late-rsvp")).toBeEnabled();
    expect(screen.getByTestId("add-late-rsvp")).toHaveTextContent("Add Late RSVP (+6)");
  });

  it("cancels an infeasible K=0 review, removes the unassigned late family, and returns to the table inspector", async () => {
    const baseline = makeEventResponse();
    const late = makeLateResponse();
    const afterDelete: EventResponse = {
      meta: { event_version: 5, active_plan_version: 2, latest_plan_version: 2 },
      event: makeEventSnapshot({ event_version: 5 }),
      active_plan: baseline.active_plan,
      candidate_plan: null,
      late_party: { ...TEST_LATE_PARTY, tags: [...TEST_LATE_PARTY.tags] },
    };
    api.getEvent.mockResolvedValueOnce(baseline).mockResolvedValueOnce(afterDelete);
    api.addLateRsvp.mockResolvedValue(late);
    api.startSolve.mockResolvedValue({ jobId: "job-zero" });
    api.getJob.mockResolvedValue({
      job: {
        ...makeJob("INFEASIBLE"),
        job_id: "job-zero",
        event_version: 4,
        base_plan_version: 2,
        chaos_cap: 0,
        plan_version: null,
        error_code: "INFEASIBLE_WITH_CHAOS_CAP",
        error_message: "No plan fits within chaos cap 0",
      },
      plan: null,
      diff: null,
    });
    api.deleteParty.mockResolvedValue(afterDelete);
    const user = userEvent.setup();

    render(<App />);
    await screen.findByTestId("floorplan-svg");
    fireEvent.change(screen.getByTestId("chaos-cap-select"), { target: { value: "0" } });
    await user.click(screen.getByTestId("add-late-rsvp"));
    await screen.findByTestId("candidate-infeasible");
    const cancel = screen.getByTestId("discard-candidate");
    expect(cancel).toHaveTextContent("Cancel review");
    expect(screen.getByTestId("try-cap-20")).toBeInTheDocument();
    expect(screen.getByTestId("retry-current-cap")).toBeInTheDocument();

    await user.click(cancel);

    await waitFor(() =>
      expect(api.deleteParty).toHaveBeenCalledWith("P111", expect.anything()),
    );
    await waitFor(() => expect(api.getEvent).toHaveBeenCalledTimes(2));
    expect(api.discardPlan).not.toHaveBeenCalled();
    await screen.findByText(
      "Review cancelled. Removed Gupta Late Family from the guest list. Your active plan is unchanged.",
    );
    expect(screen.queryByTestId("candidate-review")).not.toBeInTheDocument();
    expect(screen.getByTestId("table-inspector")).toBeInTheDocument();
    expect(screen.getByTestId("add-late-rsvp")).toBeEnabled();
    expect(screen.getByTestId("add-late-rsvp")).toHaveTextContent("Add Late RSVP (+6)");
  });

  it("never deletes a late party that is already assigned in the active committed plan", async () => {
    const late = makeLateResponse();
    const activePlan: Plan = {
      ...makePlan({ ...TEST_ASSIGNMENTS, P111: "T03" }, 2, 4),
      status: "ACTIVE",
    };
    const candidate = makeCandidate();
    const initial: EventResponse = {
      meta: { event_version: 4, active_plan_version: 2, latest_plan_version: 3 },
      event: late.event,
      active_plan: activePlan,
      candidate_plan: candidate,
      late_party: { ...TEST_LATE_PARTY, tags: [...TEST_LATE_PARTY.tags] },
    };
    api.getEvent.mockResolvedValue(initial);
    api.discardPlan.mockResolvedValue({
      plan: { ...candidate, status: "DISCARDED" },
      diff: CANDIDATE_DIFF,
      event: late.event,
    });
    const user = userEvent.setup();

    render(<App />);
    const review = await screen.findByTestId("candidate-review");
    expect(screen.getByTestId("add-late-rsvp")).toBeDisabled();
    await user.click(within(review).getByTestId("discard-candidate"));

    await waitFor(() =>
      expect(api.discardPlan).toHaveBeenCalledWith(3, 4, expect.anything()),
    );
    await screen.findByText(
      "Candidate plan v3 discarded. Your active plan is unchanged.",
    );
    expect(api.deleteParty).not.toHaveBeenCalled();
    expect(api.getEvent).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId("add-late-rsvp")).toBeDisabled();
  });

  it("refreshes and marks a candidate outdated after a stale 409 accept", async () => {
    const candidateResponse = makeCandidateResponse();
    const refreshed: EventResponse = {
      ...makeCandidateResponse(),
      meta: { event_version: 5, active_plan_version: 2, latest_plan_version: 3 },
      event: makeEventSnapshot({ event_version: 5 }),
      candidate_plan: null,
    };
    api.getEvent.mockResolvedValueOnce(candidateResponse).mockResolvedValueOnce(refreshed);
    api.getCurrentPlan.mockResolvedValue({
      meta: candidateResponse.meta,
      event: candidateResponse.event,
      active_plan: candidateResponse.active_plan,
      candidate_plan: candidateResponse.candidate_plan,
      active_diff: null,
      candidate_diff: CANDIDATE_DIFF,
    });
    api.acceptPlan.mockRejectedValue(
      new ApiClientError(409, "STALE_EVENT_VERSION", "Event version changed."),
    );
    const user = userEvent.setup();

    render(<App />);
    const review = await screen.findByTestId("candidate-review");
    expect(within(review).getByTestId("diff-moved-P02")).toBeInTheDocument();

    await user.click(screen.getByTestId("accept-candidate"));

    expect(await screen.findByTestId("stale-candidate-card")).toHaveTextContent(
      "Candidate v3 is outdated.",
    );
    expect(screen.getByTestId("flow-error")).toHaveTextContent(
      "Event version changed. We refreshed the latest event",
    );
    expect(screen.getByTestId("sidebar-stale-candidate")).toHaveTextContent(
      "Candidate v3 is outdated",
    );
    expect(api.getEvent).toHaveBeenCalledTimes(2);
    expect(screen.queryByTestId("accept-candidate")).not.toBeInTheDocument();
  });
});

describe("Phase 5 editable rules", () => {
  it("adds a typed rule and deletes an existing rule through the constraints API", async () => {
    const baseline = makeEventResponse();
    api.getEvent.mockResolvedValue(baseline);
    const addedConstraints = [
      ...TEST_CONSTRAINTS,
      {
        id: "C005",
        kind: "separate" as const,
        parties: ["P01", "P02"],
        strength: "hard" as const,
        weight: 10,
        table_id: null,
        min_comfort: null,
        label: "Keep the elders apart",
        source_text: null,
      },
    ];
    api.updateConstraints
      .mockResolvedValueOnce({
        ...baseline,
        meta: { ...baseline.meta, event_version: 4 },
        event: { ...baseline.event, event_version: 4, constraints: addedConstraints },
      })
      .mockResolvedValueOnce({
        ...baseline,
        meta: { ...baseline.meta, event_version: 5 },
        event: {
          ...baseline.event,
          event_version: 5,
          constraints: addedConstraints.filter((constraint) => constraint.id !== "C001"),
        },
      });
    const user = userEvent.setup();

    render(<App />);
    await screen.findByTestId("floorplan-svg");

    await user.click(screen.getByTestId("add-rule"));
    const modal = screen.getByRole("dialog");
    expect(modal).toHaveAccessibleName("Add a rule");
    expect(modal.closest(".modal-backdrop")?.parentElement).toBe(document.body);
    await user.type(screen.getByTestId("constraint-label"), "Keep the elders apart");
    await user.click(screen.getByTestId("constraint-party-P01"));
    await user.click(screen.getByTestId("constraint-party-P02"));
    await user.click(screen.getByTestId("save-constraint"));

    await waitFor(() => expect(api.updateConstraints).toHaveBeenCalledTimes(1));
    expect(api.updateConstraints.mock.calls[0]?.[0]).toEqual(addedConstraints);
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());

    await user.click(screen.getByTestId("edit-rule-C001"));
    expect(screen.getByRole("dialog")).toHaveAccessibleName("Edit rule");
    await user.click(screen.getByTestId("delete-constraint"));

    await waitFor(() => expect(api.updateConstraints).toHaveBeenCalledTimes(2));
    const afterDelete = api.updateConstraints.mock.calls[1]?.[0] as typeof addedConstraints;
    expect(afterDelete.map((constraint) => constraint.id)).toEqual([
      "C002",
      "C003",
      "C004",
      "C005",
    ]);
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  });
});


describe("late RSVP cleanup targeting", () => {
  it("only targets the canonical late-arrival party when unassigned in the active plan", () => {
    const baseline = makeEventResponse();
    expect(latePartyEligibleForCleanup(baseline)).toBeNull();

    const late = makeLateResponse();
    expect(latePartyEligibleForCleanup(late)?.id).toBe("P111");

    const withRegularAddition: EventResponse = {
      ...late,
      event: {
        ...late.event,
        parties: [
          ...late.event.parties,
          { ...TEST_LATE_PARTY, id: "P999", name: "CSV Family" },
        ],
      },
    };
    expect(latePartyEligibleForCleanup(withRegularAddition)?.id).toBe("P111");

    const regularOnly: EventResponse = {
      ...late,
      event: {
        ...late.event,
        parties: [
          ...TEST_PARTIES,
          { ...TEST_LATE_PARTY, id: "P999", name: "CSV Family" },
        ],
      },
    };
    expect(latePartyEligibleForCleanup(regularOnly)).toBeNull();

    const assigned: EventResponse = {
      ...late,
      active_plan: {
        ...late.active_plan!,
        assignments: { ...late.active_plan!.assignments, P111: "T03" },
      },
    };
    expect(latePartyEligibleForCleanup(assigned)).toBeNull();
  });
});

function makeBlankResponse(): EventResponse {
  return {
    meta: { event_version: 4, active_plan_version: null, latest_plan_version: 0 },
    event: makeEventSnapshot({ event_version: 4, parties: [], constraints: [] }),
    active_plan: null,
    candidate_plan: null,
    late_party: { ...TEST_LATE_PARTY, tags: [...TEST_LATE_PARTY.tags] },
  };
}

function makeFamilyParty(id: string, name: string, size: number): EventSnapshot["parties"][number] {
  return {
    id,
    name,
    size,
    wheelchair_count: 0,
    comfort_priority: 3,
    draught_sensitive: false,
    side: "bride",
    tags: ["family"],
    is_late_arrival: false,
  };
}
