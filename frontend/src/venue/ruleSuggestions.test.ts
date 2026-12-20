import { describe, expect, it } from "vitest";
import { makeEventResponse } from "@/test/fixtures";
import { projectVenue } from "@/venue/adapter";
import {
  parseRuleSuggestion,
  partyAlias,
  quickRulePrompts,
} from "@/venue/ruleSuggestions";

function testModel() {
  const response = makeEventResponse();
  return projectVenue(response.event, response.active_plan);
}

describe("local quick-rule suggestions", () => {
  it("builds dynamic prompts from party names and available tables", () => {
    const model = testModel();
    expect(partyAlias("Aarav's Family")).toBe("Aarav");
    expect(quickRulePrompts(model)).toEqual([
      "Aarav aur Meera alag",
      "Aarav ji heater ke paas",
      "Lock Table T03",
    ]);
  });

  it("suggests a reviewable separate draft for Hinglish text", () => {
    const suggestion = parseRuleSuggestion("Aarav aur Meera alag", testModel());
    expect(suggestion.draft).toMatchObject({
      kind: "separate",
      parties: ["P01", "P02"],
      strength: "hard",
      sourceText: "Aarav aur Meera alag",
    });
    expect(suggestion.draft?.label).toBe("Keep Aarav's Family & Meera's Family apart");
    expect(suggestion.hint).toContain("Review both families");
  });

  it("suggests warm preferences and comfort thresholds without saving", () => {
    const model = testModel();
    expect(parseRuleSuggestion("Meera heater ke paas", model).draft).toMatchObject({
      kind: "prefer_warm",
      parties: ["P02"],
      strength: "soft",
      label: "Prefer warm seating for Meera's Family",
    });
    expect(parseRuleSuggestion("Aarav comfort at least 80", model).draft).toMatchObject({
      kind: "min_comfort",
      parties: ["P01"],
      strength: "hard",
      minComfort: 80,
    });
  });

  it("suggests a single-family table lock and asks for missing details", () => {
    const model = testModel();
    expect(parseRuleSuggestion("lock Meera at T02", model).draft).toMatchObject({
      kind: "lock_table",
      parties: ["P02"],
      tableId: "T02",
      label: "Lock Meera's Family to T02",
    });
    expect(parseRuleSuggestion("make everyone happy", model).draft).toBeNull();
    expect(parseRuleSuggestion("  ", model)).toMatchObject({ draft: null });
  });

  it("matches short party IDs across both 2-digit and 3-digit padding", () => {
    const model = testModel();
    expect(parseRuleSuggestion("P1 and P2 apart", model).draft).toMatchObject({
      kind: "separate",
      parties: ["P01", "P02"],
    });
    const threeDigitModel = {
      ...model,
      parties: model.parties.map((party, index) => ({
        ...party,
        id: `P${String(index + 1).padStart(3, "0")}`,
      })),
    };
    expect(parseRuleSuggestion("P1 and P2 apart", threeDigitModel).draft).toMatchObject({
      kind: "separate",
      parties: ["P001", "P002"],
    });
  });

  it("prioritizes explicit table locks even when text includes 'near'", () => {
    const model = testModel();
    expect(parseRuleSuggestion("Lock Meera near Table T02", model).draft).toMatchObject({
      kind: "lock_table",
      parties: ["P02"],
      tableId: "T02",
    });
  });
});
