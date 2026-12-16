import type {
  AfternoonBonus,
  BonusAssignment,
  BonusPosition,
  BonusScheme,
  BonusSettings,
  DailyBonusAnomaly,
  DailyBonusInput,
  DailyBonusResult,
  EmployeeBonus,
  TaskBonus,
} from "./types";
import { afternoonRate } from "./afternoonRate";
import { findDuplicatedPositions } from "./duplicates";
import { earnsDailyBonus } from "./fullDay";
import { taskRate } from "./taskRate";

type ResolvedAssignment = BonusAssignment & { position: BonusPosition };

/**
 * Computes one date's bonus. Pure: the caller supplies the date's assignments, the positions with
 * their flags, the settings in force on that date, and the date's day rate when it has one.
 *
 * On a day-rate date everyone who worked earns that rate and nothing else applies. Otherwise the
 * carding line is paid, and the daily cap appears only in the EQUAL_SHARE formula: a
 * POSITION_RATE total above it is returned as is and reported as an anomaly; enforcing the cap is
 * the close gate's job.
 *
 * A bonus task replaces both for that person: the line and the day rate treat them as an
 * incomplete day, and the task pays its own amount, outside the line's total and the cap. An
 * afternoon does the same with the afternoon rate, unless it holds a task, which wins.
 */
export function calculateDailyBonus(input: DailyBonusInput): DailyBonusResult {
  const resolved = resolvePositions(input);
  const eligible = resolved.filter((assignment) => assignment.position.bonusEligible);
  const onLine = eligible.filter(earnsDailyBonus);
  const taskBonuses = payTasks(resolved, input.settings);
  const afternoonBonuses = payAfternoons(resolved, input.settings);
  if (input.dayRate !== null) {
    return { ...payDayRate(input, resolved, input.dayRate), taskBonuses, afternoonBonuses };
  }

  const scheme = deriveScheme(onLine);
  const equalShare = equalShareAmount(input.settings, onLine.length);
  const perEmployee = eligible.map((assignment) =>
    toBonus(assignment, scheme === "EQUAL_SHARE" ? equalShare : positionRate(assignment, input.settings)),
  );
  const total = sumOf(perEmployee);

  return {
    scheme,
    perEmployee,
    total,
    anomalies: [
      ...findDuplicateOccupancy(input, scheme),
      ...findAboveDailyCap(total, input.settings),
    ],
    taskBonuses,
    afternoonBonuses,
  };
}

/**
 * The daily cap does not apply: the day rate is a fixed amount per person, not a shared pot.
 *
 * Assumption, docs/DOMAIN.md §5e, to confirm with HR: an afternoon on a Saturday, Sunday or holiday
 * earns the afternoon rate, not the day rate. `toBonus` lists it here at zero, through
 * `earnsDailyBonus`, and `payAfternoons` pays it on every date. If HR answers otherwise, this is
 * the place to pay it the day rate, and `payAfternoons` to skip day-rate dates.
 */
function payDayRate(
  input: DailyBonusInput,
  resolved: readonly ResolvedAssignment[],
  dayRate: number,
): Omit<DailyBonusResult, "taskBonuses" | "afternoonBonuses"> {
  const perEmployee = resolved
    .filter((assignment) => !assignment.position.absence)
    .map((assignment) => toBonus(assignment, dayRate));
  return {
    scheme: "DAY_RATE",
    perEmployee,
    total: sumOf(perEmployee),
    anomalies: findDuplicateOccupancy(input, "DAY_RATE"),
  };
}

/** Late and early marks do not take a task away: the work was done. An absence cannot hold one. */
function payTasks(resolved: readonly ResolvedAssignment[], settings: BonusSettings): TaskBonus[] {
  return resolved.flatMap(({ employeeId, positionId, bonusTaskId, position }) =>
    bonusTaskId !== null && !position.absence
      ? [{ employeeId, positionId, bonusTaskId, amount: taskRate(settings, bonusTaskId) }]
      : [],
  );
}

/**
 * Late and early marks do not take an afternoon away. A bonus task wins, so its holder is paid in
 * the task bonuses only. An absence is never an afternoon: the database stores it as a morning.
 */
function payAfternoons(resolved: readonly ResolvedAssignment[], settings: BonusSettings): AfternoonBonus[] {
  return resolved.flatMap(({ employeeId, positionId, bonusTaskId, shift, position }) =>
    shift === "AFTERNOON" && bonusTaskId === null && !position.absence
      ? [{ employeeId, positionId, amount: afternoonRate(settings) }]
      : [],
  );
}

/** An incomplete day, a day on a bonus task or an afternoon is listed at zero whatever the scheme would pay. */
function toBonus(assignment: ResolvedAssignment, amount: number): EmployeeBonus {
  return {
    employeeId: assignment.employeeId,
    positionId: assignment.positionId,
    amount: earnsDailyBonus(assignment) ? amount : 0,
    late: assignment.late,
    leftEarly: assignment.leftEarly,
    bonusTaskId: assignment.bonusTaskId,
    shift: assignment.shift,
  };
}

function sumOf(entries: readonly EmployeeBonus[]): number {
  return entries.reduce((sum, entry) => sum + entry.amount, 0);
}

function resolvePositions(input: DailyBonusInput): ResolvedAssignment[] {
  const positionsById = new Map(input.positions.map((position) => [position.id, position]));
  return input.assignments.map((assignment) => {
    const position = positionsById.get(assignment.positionId);
    if (!position) {
      throw new Error(`Assignment references unknown position ${assignment.positionId}`);
    }
    return { ...assignment, position };
  });
}

function deriveScheme(eligible: readonly ResolvedAssignment[]): BonusScheme {
  return eligible.some((assignment) => assignment.position.triggersEqualShare)
    ? "EQUAL_SHARE"
    : "POSITION_RATE";
}

/** A missing rate is a configuration gap; paying zero would hide it inside a plausible total. */
function positionRate(assignment: ResolvedAssignment, settings: BonusSettings): number {
  if (!earnsDailyBonus(assignment)) return 0;
  const rate = settings.positionRates.get(assignment.positionId);
  if (rate === undefined) {
    throw new Error(`No rate in force for rate-bearing position ${assignment.positionId}`);
  }
  return rate;
}

/** floor(min(maxAmountPerPerson, dailyCap / n)), in integer arithmetic. */
function equalShareAmount(settings: BonusSettings, eligibleCount: number): number {
  if (eligibleCount === 0) return 0;
  const flooredShare = (settings.dailyCap - (settings.dailyCap % eligibleCount)) / eligibleCount;
  return Math.min(settings.maxAmountPerPerson, flooredShare);
}

/** Loud under POSITION_RATE, where the extra occupant is paid; quiet otherwise. */
function findDuplicateOccupancy(input: DailyBonusInput, scheme: BonusScheme): DailyBonusAnomaly[] {
  return findDuplicatedPositions(input.assignments, input.positions).map((duplicate) => ({
    kind: "DUPLICATE_OCCUPANCY",
    ...duplicate,
    affectsAmount: scheme === "POSITION_RATE",
  }));
}

function findAboveDailyCap(total: number, settings: BonusSettings): DailyBonusAnomaly[] {
  return total > settings.dailyCap
    ? [{ kind: "ABOVE_DAILY_CAP", total, dailyCap: settings.dailyCap }]
    : [];
}
