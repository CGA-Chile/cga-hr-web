import { describe, expect, it } from "vitest";
import type { BonusPosition, BonusSettingsVersion } from "@/domain/bonus/types";
import { calculateDates, type LiveAssignment } from "./dailyBonuses";

// Fictional amounts, never production's.
const VERSION: BonusSettingsVersion = {
  effectiveFrom: "2026-01-01",
  effectiveTo: null,
  dailyCap: 15_000,
  maxAmountPerPerson: 2_500,
  dayRates: null,
  positionRates: new Map([["rieter", 4_000]]),
  taskRates: new Map([["truck", 3_000]]),
  afternoonRate: null,
};
const POSITIONS: BonusPosition[] = [{ id: "rieter", bonusEligible: true, triggersEqualShare: false, absence: false }];

function assignment(date: string, extra: Partial<LiveAssignment> = {}): LiveAssignment {
  return {
    id: `${date}-${extra.employeeId ?? "ana"}`,
    date,
    employeeId: "ana",
    positionId: "rieter",
    late: false,
    leftEarly: false,
    bonusTaskId: null,
    shift: "MORNING",
    settledAmount: null,
    ...extra,
  };
}

describe("calculateDates", () => {
  it("leaves unpriced only the date with an afternoon before any afternoon rate exists", () => {
    const days = calculateDates(
      [assignment("2026-07-06"), assignment("2026-07-07", { shift: "AFTERNOON" })],
      POSITIONS,
      [VERSION],
      new Map(),
    );

    expect(days.map((day) => [day.date, day.result?.total ?? null])).toEqual([
      ["2026-07-06", 4_000],
      ["2026-07-07", null],
    ]);
  });

  it("prices an afternoon with a task by the task, so it needs no afternoon rate", () => {
    const [day] = calculateDates(
      [assignment("2026-07-07", { shift: "AFTERNOON", bonusTaskId: "truck" })],
      POSITIONS,
      [VERSION],
      new Map(),
    );

    expect(day.result?.taskBonuses).toMatchObject([{ amount: 3_000 }]);
  });
});
