import type { BonusAssignment, BonusSettings } from "./types";

/** An afternoon under a version without an afternoon rate is a configuration gap; paying zero would hide it. */
export function afternoonRate(settings: Pick<BonusSettings, "afternoonRate">): number {
  if (settings.afternoonRate === null) {
    throw new Error("No afternoon rate in force");
  }
  return settings.afternoonRate;
}

/**
 * Whether these settings can price the date's afternoons. Before the admin sets the first afternoon
 * rate, a date with an afternoon is unpriced, like a date no version covers, rather than a failure
 * of every screen that calculates it. A task wins over the afternoon, so its holder needs no rate.
 */
export function pricesAfternoons(
  settings: Pick<BonusSettings, "afternoonRate">,
  assignments: readonly Pick<BonusAssignment, "shift" | "bonusTaskId">[],
): boolean {
  return (
    settings.afternoonRate !== null ||
    !assignments.some((assignment) => assignment.shift === "AFTERNOON" && assignment.bonusTaskId === null)
  );
}
