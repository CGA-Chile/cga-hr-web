import { describe, expect, it } from "vitest";
import { findDuplicatedPositions } from "./duplicates";
import type { BonusPosition, Shift } from "./types";

const RIETER: BonusPosition = { id: "rieter", bonusEligible: true, triggersEqualShare: false, absence: false };
const PACKING_ACM: BonusPosition = { id: "packing-acm", bonusEligible: true, triggersEqualShare: true, absence: false };
const BODEGA: BonusPosition = { id: "bodega", bonusEligible: false, triggersEqualShare: false, absence: false };
const POSITIONS = [RIETER, PACKING_ACM, BODEGA];

type Marks = { late?: boolean; leftEarly?: boolean; shift?: Shift };

const seat = (employeeId: string, position: BonusPosition, marks: Marks = {}) => ({
  employeeId,
  positionId: position.id,
  late: marks.late ?? false,
  leftEarly: marks.leftEarly ?? false,
  bonusTaskId: null,
  shift: marks.shift ?? "MORNING",
});

describe("duplicated positions, found without any amount", () => {
  it("reports a rate-bearing position held by two people", () => {
    expect(findDuplicatedPositions([seat("a", RIETER), seat("b", RIETER)], POSITIONS)).toEqual([
      { positionId: RIETER.id, occupantCount: 2 },
    ]);
  });

  it("ignores scheme triggers and positions off the line, which legitimately hold several people", () => {
    const assignments = [seat("a", PACKING_ACM), seat("b", PACKING_ACM), seat("c", BODEGA), seat("d", BODEGA)];

    expect(findDuplicatedPositions(assignments, POSITIONS)).toEqual([]);
  });

  it("does not count a late arrival as an occupant", () => {
    expect(findDuplicatedPositions([seat("a", RIETER, { late: true }), seat("b", RIETER)], POSITIONS)).toEqual([]);
  });

  it("does not count someone who left early as an occupant", () => {
    expect(findDuplicatedPositions([seat("a", RIETER, { leftEarly: true }), seat("b", RIETER)], POSITIONS)).toEqual([]);
  });

  it("does not count an afternoon as an occupant of the morning's position", () => {
    expect(findDuplicatedPositions([seat("a", RIETER, { shift: "AFTERNOON" }), seat("b", RIETER)], POSITIONS)).toEqual([]);
  });

  it("does not mark two people on one position in the afternoon (docs/DOMAIN.md §5e, to confirm with HR)", () => {
    const assignments = [seat("a", RIETER, { shift: "AFTERNOON" }), seat("b", RIETER, { shift: "AFTERNOON" })];

    expect(findDuplicatedPositions(assignments, POSITIONS)).toEqual([]);
  });
});
