import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { makeEventResponse } from "@/test/fixtures";
import type { PlanDiff } from "@/types/contracts";
import { projectVenue } from "@/venue/adapter";
import { candidateScenePlan } from "@/venue/diff";
import { FloorplanSvg } from "@/venue/FloorplanSvg";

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

describe("candidateScenePlan", () => {
  it("converts added tables and moved arcs for the 3D scene", () => {
    expect(candidateScenePlan(DIFF)).toEqual({
      addedTables: ["T03"],
      movedTables: ["T02", "T03"],
      moves: [{ from: "T02", to: "T03" }],
    });
    expect(candidateScenePlan(null)).toBeNull();
    expect(candidateScenePlan({ ...DIFF, added_parties: [], moved_parties: [] })).toBeNull();
  });
});

describe("FloorplanSvg candidate diff rendering", () => {
  it("draws dashed movement arcs and marks added and moved tables", () => {
    const response = makeEventResponse();
    const model = projectVenue(response.event, response.active_plan);
    render(
      <FloorplanSvg
        model={model}
        selectedId={null}
        onSelect={vi.fn()}
        activeRule={null}
        planDiff={DIFF}
      />,
    );

    const arc = screen.getByTestId("diff-arc-P02");
    expect(arc.querySelectorAll("path")).toHaveLength(2);
    expect(arc.querySelector(".fp-diff-arc-line")).toHaveAttribute(
      "marker-end",
      "url(#fp-diff-arrow)",
    );
    expect(screen.getByTestId("table-T03")).toHaveClass("fp-diff-new");
    expect(screen.getByTestId("table-T02")).toHaveClass("fp-diff-moved");
    expect(screen.getByTestId("table-T03")).toHaveAttribute(
      "aria-label",
      expect.stringContaining("new late RSVP table"),
    );
  });
});
