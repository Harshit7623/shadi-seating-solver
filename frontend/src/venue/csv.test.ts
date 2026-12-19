import { describe, expect, it } from "vitest";
import { makeEventResponse } from "@/test/fixtures";
import { projectVenue } from "@/venue/adapter";
import { buildPlanCsv } from "@/venue/csv";

function modelForCsv() {
  const response = makeEventResponse();
  return projectVenue(response.event, response.active_plan);
}

describe("buildPlanCsv", () => {
  it("exports only assigned parties grouped by table and party id", () => {
    const csv = buildPlanCsv(modelForCsv());
    const lines = csv.split("\r\n");

    expect(lines).toHaveLength(3);
    expect(lines[0]).toBe(
      [
        "Table ID",
        "Table",
        "Party ID",
        "Party",
        "Guests",
        "Wheelchairs",
        "Comfort",
        "Zone",
      ]
        .map((value) => `"${value}"`)
        .join(","),
    );
    expect(lines[1]).toBe(
      '"T01","Table 01","P01","Aarav\'s Family","4","1","85","Warm"',
    );
    expect(lines[2]).toBe('"T02","Table 02","P02","Meera\'s Family","3","0","35","Draught"');
    expect(csv).not.toContain("P03");
    expect(csv).not.toContain("Late Guests");
  });

  it("exports only the header when no plan is active", () => {
    const response = makeEventResponse({ withPlan: false });
    const model = projectVenue(response.event, response.active_plan);
    expect(buildPlanCsv(model).split("\r\n")).toHaveLength(1);
  });

  it("escapes quotes and neutralises spreadsheet formulas", () => {
    const model = modelForCsv();
    const party = model.tables[0]?.parties[0];
    if (!party) throw new Error("Expected a seated party");
    party.name = '=SUM(A1:A2) "plus"';

    const csv = buildPlanCsv(model);
    expect(csv.split("\r\n")[1]).toContain('"\'=SUM(A1:A2) ""plus"""');
  });
});
