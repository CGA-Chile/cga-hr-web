import type { BonusSettings } from "./types";

/** An afternoon under a version without an afternoon rate is a configuration gap; paying zero would hide it. */
export function afternoonRate(settings: Pick<BonusSettings, "afternoonRate">): number {
  if (settings.afternoonRate === null) {
    throw new Error("No afternoon rate in force");
  }
  return settings.afternoonRate;
}
