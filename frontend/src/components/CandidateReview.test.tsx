import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CandidateReview } from "@/components/CandidateReview";
import type { PlanDiff } from "@/types/contracts";
import { makeEventResponse, makePlan } from "@/test/fixtures";

afterEach(cleanup);

const DIFF: PlanDiff = {
  has_previous: true,
  added_parties: [
    { party_id: "P111", name: "Mishra Late Family", size: 6, table_id: "T03" },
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
