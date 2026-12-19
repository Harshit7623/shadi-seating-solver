import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it } from "vitest";
import { PlanProof } from "@/components/PlanProof";
import { makeEventResponse, makeJob } from "@/test/fixtures";

afterEach(cleanup);

describe("PlanProof telemetry", () => {
  it("shows only real persisted snapshot and current job values", async () => {
    const response = makeEventResponse();
    const user = userEvent.setup();
    render(
      <PlanProof
        activePlan={response.active_plan}
        eventVersion={3}
        job={makeJob("SUCCEEDED")}
      />,
    );

    expect(screen.getByTestId("proof-trigger")).toHaveTextContent("Verified by AWS solver");
    expect(screen.getByTestId("proof-trigger")).toHaveTextContent("Plan v2 · Event v3");

    await user.click(screen.getByTestId("proof-trigger"));
    const popover = screen.getByTestId("proof-popover");
    expect(popover).toHaveTextContent("Plan v2 is live.");
    expect(popover).toHaveTextContent("v3");
    expect(popover).toHaveTextContent("OPTIMAL");
    expect(popover).toHaveTextContent("Active plan");
    expect(popover).toHaveTextContent("1.3s");
    expect(popover).toHaveTextContent("900 ms");
    expect(popover).toHaveTextContent("1.2s");
    expect(popover).toHaveTextContent("job-42");
    expect(popover).toHaveTextContent("SUCCEEDED");
    expect(popover).not.toHaveTextContent("Bedrock");
  });

  it("omits job details after a refresh and closes with Escape", async () => {
    const response = makeEventResponse();
    const user = userEvent.setup();
    render(
      <PlanProof
        activePlan={response.active_plan}
        eventVersion={3}
        job={null}
      />,
    );

    await user.click(screen.getByTestId("proof-trigger"));
    const popover = screen.getByTestId("proof-popover");
    expect(popover).not.toHaveTextContent("Solver job");
    expect(popover).not.toHaveTextContent("job-42");
    expect(popover).toHaveTextContent(
      "Job details are omitted after a refresh because no active job is in memory.",
    );

    await user.keyboard("{Escape}");
    expect(screen.queryByTestId("proof-popover")).not.toBeInTheDocument();
  });
});
