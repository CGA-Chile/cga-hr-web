import type { DailyBonusAnomaly, DailyBonusResult, IsoDate } from "@/domain/bonus/types";

/** A live assignment the calculation pays. `settledAmount` is set once a close froze it. */
export type SettlementAssignment = {
  employeeId: string;
  positionId: string;
  settledAmount: number | null;
};

/**
 * One date the close would touch: its live paid assignments, settled or not, and the
 * calculation over all of them at the date's real n, with the settings in force on that date.
 */
export type SettlementDay = {
  date: IsoDate;
  dailyCap: number;
  assignments: readonly SettlementAssignment[];
  calculation: DailyBonusResult;
};

/** An admin's recorded approval to settle `date` at `approvedAmount`, above the cap. */
export type ValidatedExcess = {
  date: IsoDate;
  approvedAmount: number;
};

export type CloseCandidate = {
  startDate: IsoDate;
  endDate: IsoDate;
  days: readonly SettlementDay[];
  validatedExcesses: readonly ValidatedExcess[];
};

export type SettlementKind = "PERIOD" | "CARRY_OVER";

export type SettlementEntry = {
  date: IsoDate;
  employeeId: string;
  positionId: string;
  amount: number;
  kind: SettlementKind;
};

export type BlockingDate = {
  date: IsoDate;
  anomalies: DailyBonusAnomaly[];
};

/** A date whose settled total would exceed the cap and cannot be corrected (docs/adr/0008). */
export type ExcessRequiringValidation = {
  date: IsoDate;
  settledTotal: number;
  dailyCap: number;
  validated: boolean;
};

export type ClosePlan = {
  toSettle: SettlementEntry[];
  periodTotal: number;
  carryOverTotal: number;
  blockingDates: BlockingDate[];
  excessesRequiringValidation: ExcessRequiringValidation[];
  canClose: boolean;
};

/**
 * A bonus task no close has paid yet. `paidAmount` is what that person's date already settled on
 * the line or the day rate, frozen before the task was marked.
 */
export type OwedTask = {
  assignmentId: string;
  date: IsoDate;
  employeeId: string;
  bonusTaskId: string;
  paidAmount: number;
};

export type TaskSettlementEntry = Omit<OwedTask, "paidAmount"> & {
  amount: number;
  kind: SettlementKind;
};

export type TaskSettlementPlan = {
  toSettle: TaskSettlementEntry[];
  /** Dates with a task owed and no settings version to price it with. */
  unpricedDates: IsoDate[];
};

/**
 * An afternoon no close has paid yet. `paidAmount` is what that person's date already settled on
 * the line, the day rate, a bonus task or an earlier afternoon settlement.
 */
export type OwedAfternoon = {
  assignmentId: string;
  date: IsoDate;
  employeeId: string;
  paidAmount: number;
};

export type AfternoonSettlementEntry = Omit<OwedAfternoon, "paidAmount"> & {
  amount: number;
  kind: SettlementKind;
};

export type AfternoonSettlementPlan = {
  toSettle: AfternoonSettlementEntry[];
  /** Dates with an afternoon owed and no settings version to price it with. */
  unpricedDates: IsoDate[];
};
