import { describe, expect, it } from "vitest";
import {
  aisleSide,
  CENTRAL_AISLE_RUNNER_WIDTH,
  CENTRAL_AISLE_SHIFT,
  comfortZone,
  hallAisleOffset,
  mapHallToScene,
  projectVenue,
  SCENE_X_SPAN,
  SCENE_Z_SPAN,
  SCENE_Z_START,
} from "@/venue/adapter";
import { makeEventResponse } from "@/test/fixtures";

describe("projectVenue", () => {
  it("projects assignments, zones, lock state and rule highlights", () => {
    const response = makeEventResponse();
    const model = projectVenue(response.event, response.active_plan);

    expect(model.tables).toHaveLength(3);
    expect(model.totalSeats).toBe(32);
    expect(model.seatedGuests).toBe(7);
    expect(model.unassignedGuests).toBe(2);
    expect(model.attendeeCount).toBe(9);
    expect(model.averageComfort).toBeCloseTo((85 * 4 + 35 * 3) / 7, 4);
    expect(model.metrics.average_comfort).toBeCloseTo(63.571, 3);

    const [t01, t02, t03] = model.tables;
    expect(t01).toMatchObject({
      id: "T01",
      seated: 4,
      zone: "Warm",
      locked: false,
      wheelchairUsed: 1,
      openSeats: 6,
      sourceX: 135,
      sourceY: 140,
    });
    expect(t02).toMatchObject({
      id: "T02",
      seated: 3,
      zone: "Draught",
      locked: true,
      openSeats: 7,
    });
    expect(t03).toMatchObject({ id: "T03", seated: 0, zone: "Neutral", locked: false });

    const p01 = model.parties.find((party) => party.id === "P01");
    const p03 = model.parties.find((party) => party.id === "P03");
    expect(p01).toMatchObject({ tableId: "T01", tableLabel: "Table 01", tag: "Wheelchair access" });
    expect(p03).toMatchObject({ tableId: null, tableLabel: null, tag: "Late arrival" });
    expect(model.tables[0]?.parties.map((party) => party.id)).toEqual(["P01"]);
    expect(model.tables[1]?.parties.map((party) => party.id)).toEqual(["P02"]);
    expect(model.tables[2]?.parties).toEqual([]);

    const byId = new Map(model.rules.map((rule) => [rule.id, rule]));
    expect(byId.get("C001")).toMatchObject({
      tableIds: ["T01", "T02"],
      pairArc: ["T01", "T02"],
      partyNames: ["Aarav's Family", "Meera's Family"],
    });
    expect(byId.get("C001")?.meta).toContain("Keep apart");
    expect(byId.get("C001")?.meta).toContain("Table 01");
    expect(byId.get("C002")).toMatchObject({ tableIds: ["T01"], minComfort: 70 });
    expect(byId.get("C003")).toMatchObject({ tableIds: ["T02"], tableId: "T02" });
    expect(byId.get("C003")?.meta).toContain("Locked to Table 02");
    expect(byId.get("C004")).toMatchObject({ tableIds: ["T01"], strength: "soft" });
    expect(byId.get("C004")?.meta).toContain("Weight 3");
  });


  it("opens the central aisle by moving tables and heaters outward without changing source coordinates", () => {
    const response = makeEventResponse();
    const model = projectVenue(response.event, response.active_plan);
    const [t01, t02, t03] = model.tables;
    const heater = model.heaters[0];

    expect(aisleSide(135, 1200)).toBe(-1);
    expect(aisleSide(600, 1200)).toBe(0);
    expect(aisleSide(1065, 1200)).toBe(1);
    expect(hallAisleOffset(600, 1200)).toBe(0);
    expect(CENTRAL_AISLE_SHIFT).toBeGreaterThan(0);
    expect(CENTRAL_AISLE_RUNNER_WIDTH).toBeGreaterThan(2);

    // Raw API coordinates stay intact for telemetry, labels and exports.
    expect(t01).toMatchObject({ sourceX: 135, sourceY: 140 });
    expect(heater).toMatchObject({ sourceX: 300, sourceY: 215 });

    // Every left-side table shifts inward-to-outward by the same aisle offset.
    const sourceOffset = (CENTRAL_AISLE_SHIFT * response.event.hall.width) / SCENE_X_SPAN;
    expect(t01?.displaySourceX).toBeCloseTo(135 - sourceOffset, 4);
    expect(t02?.displaySourceX).toBeCloseTo(270 - sourceOffset, 4);
    expect(t03?.displaySourceX).toBeCloseTo(405 - sourceOffset, 4);
    expect(t01?.x).toBeCloseTo(mapHallToScene(135, 140, 1200, 900).x - CENTRAL_AISLE_SHIFT, 5);
    expect(t01?.z).toBe(mapHallToScene(135, 140, 1200, 900).z);
    expect(heater?.displaySourceX).toBeCloseTo(300 - sourceOffset, 4);
    expect(heater?.x).toBeCloseTo(mapHallToScene(300, 215, 1200, 900).x - CENTRAL_AISLE_SHIFT, 5);
  });

  it("shows an empty venue preview when no plan is active", () => {
    const response = makeEventResponse({ withPlan: false });
    const model = projectVenue(response.event, response.active_plan);

    expect(model.seatedGuests).toBe(0);
    expect(model.unassignedGuests).toBe(9);
    expect(model.averageComfort).toBe(0);
    expect(model.tables.every((table) => !table.locked && table.parties.length === 0)).toBe(true);
    expect(model.rules.find((rule) => rule.id === "C001")).toMatchObject({
      tableIds: [],
      pairArc: null,
    });
    expect(model.rules.find((rule) => rule.id === "C004")?.tableIds).toEqual(["T01"]);
  });
});

describe("venue coordinates and comfort zones", () => {
  it("maps hall edges to the scene bounds", () => {
    expect(mapHallToScene(0, 0, 1200, 900)).toEqual({ x: -SCENE_X_SPAN / 2, z: SCENE_Z_START });
    const far = mapHallToScene(1200, 900, 1200, 900);
    expect(far.x).toBeCloseTo(SCENE_X_SPAN / 2, 6);
    expect(far.z).toBeCloseTo(SCENE_Z_START + SCENE_Z_SPAN, 6);
    expect(mapHallToScene(1200, 900, 1200, 900).x).toBe(14);
  });

  it("classifies warm, neutral and draught zones at the correct thresholds", () => {
    expect(comfortZone(100)).toBe("Warm");
    expect(comfortZone(76)).toBe("Warm");
    expect(comfortZone(75)).toBe("Neutral");
    expect(comfortZone(43)).toBe("Neutral");
    expect(comfortZone(42)).toBe("Draught");
    expect(comfortZone(0)).toBe("Draught");
  });
});
