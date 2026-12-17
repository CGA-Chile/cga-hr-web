import { afternoonRate } from "@/domain/bonus/afternoonRate";
import { findSettingsInForce } from "@/domain/bonus/settingsInForce";
import type { BonusSettingsVersion, IsoDate } from "@/domain/bonus/types";
import type { AfternoonSettlementEntry, AfternoonSettlementPlan, OwedAfternoon } from "./types";

type AfternoonCloseCandidate = {
  startDate: IsoDate;
  endDate: IsoDate;
  owed: readonly OwedAfternoon[];
  versions: readonly BonusSettingsVersion[];
};

/**
 * The afternoons a close pays: every afternoon owed on or before the period's end, at the rate in
 * force on its date. An afternoon is the person's only bonus that day, so what was already frozen
 * for that date is deducted, never below zero: a day changed to the afternoon after a close tops it
 * up to the afternoon rate and never pays the day twice. Same rule as the bonus tasks.
 */
export function planAfternoonSettlements(candidate: AfternoonCloseCandidate): AfternoonSettlementPlan {
  const due = candidate.owed.filter((day) => day.date <= candidate.endDate);
  const unpricedDates = new Set<IsoDate>();
  const toSettle = due.flatMap((day): AfternoonSettlementEntry[] => {
    const settings = findSettingsInForce(day.date, candidate.versions);
    if (!settings || settings.afternoonRate === null) {
      unpricedDates.add(day.date);
      return [];
    }
    const { paidAmount, ...afternoon } = day;
    return [
      {
        ...afternoon,
        amount: Math.max(0, afternoonRate(settings) - paidAmount),
        kind: day.date < candidate.startDate ? "CARRY_OVER" : "PERIOD",
      },
    ];
  });
  return { toSettle, unpricedDates: [...unpricedDates].sort() };
}
