import { describe, expect, it } from "vitest";
import type { BonusSettingsVersion } from "@/domain/bonus/types";
import { planAfternoonSettlements } from "./planAfternoonSettlements";
import type { OwedAfternoon } from "./types";

// Fictional amounts, never production's.
const VERSION: BonusSettingsVersion = {
  effectiveFrom: "2026-01-01",
  effectiveTo: "2026-06-30",
  dailyCap: 15_000,
  maxAmountPerPerson: 2_500,
  dayRates: null,
  positionRates: new Map(),
  taskRates: new Map(),
  afternoonRate: 5_000,
};
const LATER: BonusSettingsVersion = {
  ...VERSION,
  effectiveFrom: "2026-07-01",
  effectiveTo: null,
  afternoonRate: 6_000,
};

function owed(date: string, paidAmount = 0): OwedAfternoon {
  return { assignmentId: `assignment-${date}`, date, employeeId: "employee", paidAmount };
}

function plan(days: OwedAfternoon[], versions = [VERSION, LATER]) {
  return planAfternoonSettlements({ startDate: "2026-07-01", endDate: "2026-07-31", owed: days, versions });
}

describe("planAfternoonSettlements", () => {
  it("pays an afternoon of the period at the rate in force on its date", () => {
    expect(plan([owed("2026-07-10")]).toSettle).toEqual([
      { assignmentId: "assignment-2026-07-10", date: "2026-07-10", employeeId: "employee", amount: 6_000, kind: "PERIOD" },
    ]);
  });

  it("carries over an afternoon of a closed period at the rate in force on its own date", () => {
    expect(plan([owed("2026-06-10")]).toSettle).toMatchObject([{ amount: 5_000, kind: "CARRY_OVER" }]);
  });

  it("case 44: a day the line paid 4.000 and then changed to the afternoon carries over the difference", () => {
    expect(plan([owed("2026-06-10", 4_000)]).toSettle).toMatchObject([{ amount: 1_000, kind: "CARRY_OVER" }]);
  });

  it("case 45: a Saturday the day rate paid 6.000 carries over nothing, and never a negative amount", () => {
    expect(plan([owed("2026-06-13", 6_000)]).toSettle).toMatchObject([{ amount: 0, kind: "CARRY_OVER" }]);
  });

  it("leaves days after the period's end for a later close", () => {
    expect(plan([owed("2026-08-01")]).toSettle).toEqual([]);
  });

  it("reports a date no settings version covers instead of guessing an amount", () => {
    const result = plan([owed("2025-12-31")]);

    expect(result.toSettle).toEqual([]);
    expect(result.unpricedDates).toEqual(["2025-12-31"]);
  });

  it("reports a date whose version has no afternoon rate, rather than paying it zero or failing the close", () => {
    const result = plan([owed("2026-06-10"), owed("2026-07-10")], [{ ...VERSION, afternoonRate: null }, LATER]);

    expect(result.toSettle).toMatchObject([{ date: "2026-07-10", amount: 6_000 }]);
    expect(result.unpricedDates).toEqual(["2026-06-10"]);
  });
});
