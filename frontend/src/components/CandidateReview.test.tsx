import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CandidateReview } from "@/components/CandidateReview";
import type { PlanDiff } from "@/types/contracts";
import { makeEventResponse, makeJob, makePlan } from "@/test/fixtures";

afterEach(cleanup);

const DIFF: PlanDiff = {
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

describe("CandidateReview table focus", () => {
  it("lets added and moved rows request 3D focus on their tables", async () => {
    const response = makeEventResponse();
    const candidate = makePlan({ P01: "T01", P02: "T03", P111: "T03" }, 3, 4);
    const onFocusTables = vi.fn();
    const user = userEvent.setup();

    render(
      <CandidateReview
        activePlan={response.active_plan}
        event={response.event}
        lateParty={response.late_party}
        candidatePlan={candidate}
        candidateDiff={DIFF}
        chaosCap={20}
        staleCandidate={null}
        reviewFailure={null}
        isSolving={false}
        isApplying={false}
        onSelectCap={vi.fn()}
        onSolveCap={vi.fn()}
        onAccept={vi.fn()}
        onDiscard={vi.fn()}
        onDismissStale={vi.fn()}
        onFocusTables={onFocusTables}
      />,
    );

    const added = screen.getByTestId("diff-added-P111");
    const moved = screen.getByTestId("diff-moved-P02");
    expect(added.tagName).toBe("BUTTON");
    expect(moved.tagName).toBe("BUTTON");

    await user.click(added);
    expect(onFocusTables).toHaveBeenLastCalledWith(["T03"]);

    await user.click(moved);
    expect(onFocusTables).toHaveBeenLastCalledWith(["T02", "T03"]);
  });
});

describe("CandidateReview infeasible recovery", () => {
  it("offers Cancel review beside Retry and Try Cap 20 without a candidate plan", async () => {
    const response = makeEventResponse();
    const onDiscard = vi.fn();
    const user = userEvent.setup();

    render(
      <CandidateReview
        activePlan={response.active_plan}
        event={response.event}
        lateParty={response.late_party}
        candidatePlan={null}
        candidateDiff={null}
        chaosCap={0}
        staleCandidate={null}
        reviewFailure={{
          job: {
            ...makeJob("INFEASIBLE"),
            chaos_cap: 0,
            error_code: "INFEASIBLE_WITH_CHAOS_CAP",
            error_message: "No plan fits within chaos cap 0",
          },
          chaosCap: 0,
        }}
        isSolving={false}
        isApplying={false}
        onSelectCap={vi.fn()}
        onSolveCap={vi.fn()}
        onAccept={vi.fn()}
        onDiscard={onDiscard}
        onDismissStale={vi.fn()}
        onFocusTables={vi.fn()}
      />,
    );

    const card = screen.getByTestId("candidate-infeasible");
    expect(card).toHaveTextContent("No room without moving existing guests.");
    expect(screen.getByTestId("retry-current-cap")).toBeInTheDocument();
    expect(screen.getByTestId("try-cap-20")).toBeInTheDocument();
    const cancel = screen.getByTestId("discard-candidate");
    expect(cancel).toHaveTextContent("Cancel review");

    await user.click(cancel);
    expect(onDiscard).toHaveBeenCalledWith(null);
  });
});
