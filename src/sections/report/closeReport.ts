import { dayRateOn } from "@/domain/bonus/dayRate";
import { findSettingsInForce } from "@/domain/bonus/settingsInForce";
import type { BonusScheme, IsoDate } from "@/domain/bonus/types";
import { isPeriodBonusKind } from "@/domain/periodBonus/kind";
import type { PeriodBonusKind } from "@/domain/periodBonus/types";
import { loadCalendar, loadSettingsVersions } from "@/sections/bonus/dailyBonuses";
import { fullName } from "@/sections/day/queries";
import type { Period } from "@/sections/periods/queries";
import { fetchAllRows, orThrow, type ServerSupabase } from "@/utils/supabase/query";

/** The bonuses a close reports, each kept apart. Every bonus task shares one column; each line names its task. */
export type BonusAmounts = {
  carding: number;
  dayRate: number;
  production: number;
  compliance: number;
  tasks: number;
  afternoon: number;
};

export const REPORT_BONUSES = [
  "carding",
  "dayRate",
  "production",
  "compliance",
  "tasks",
  "afternoon",
] as const satisfies readonly (keyof BonusAmounts)[];

export type ReportLine = {
  date: IsoDate;
  positionName: string;
  scheme: BonusScheme;
  amount: number;
  carryOver: boolean;
};

/** One settlement row of a period bonus: the days of `originName`, paid by this close. */
export type PeriodBonusLine = {
  bonus: PeriodBonusKind;
  originName: string;
  carryOver: boolean;
  days: number;
  workingDays: number | null;
  strikes: number;
  reprimanded: boolean;
  amount: number;
};

/** One bonus task paid by this close. On a day whose line amount was already frozen, the top-up. */
export type TaskLine = {
  date: IsoDate;
  taskName: string;
  amount: number;
  carryOver: boolean;
};

/** One afternoon paid by this close. On a day whose amount was already frozen, the top-up. */
export type AfternoonLine = {
  date: IsoDate;
  positionName: string;
  amount: number;
  carryOver: boolean;
};

export type ReportRow = {
  employeeId: string;
  name: string;
  nationalId: string | null;
  amounts: BonusAmounts;
  /** The part of each amount that is carry-over from earlier periods. */
  carryOver: BonusAmounts;
  total: number;
  lines: ReportLine[];
  periodBonusLines: PeriodBonusLine[];
  taskLines: TaskLine[];
  afternoonLines: AfternoonLine[];
};

export type CloseReport = {
  rows: ReportRow[];
  amounts: BonusAmounts;
  total: number;
};

export type Person = { name: string; nationalId: string | null };
export type DailyEntry = ReportLine & { employeeId: string; person: Person };
export type PeriodBonusEntry = PeriodBonusLine & { employeeId: string; person: Person };
export type TaskEntry = TaskLine & { employeeId: string; person: Person };
export type AfternoonEntry = AfternoonLine & { employeeId: string; person: Person };

/**
 * What a closed period paid, per person and per bonus. Amounts are the frozen values, never
 * recalculated: what was paid is what is reported. An assignment deleted after it was paid is
 * still here, because the money still went out.
 *
 * The scheme shown for a date is the one its paid amounts were settled under: it considers only
 * assignments settled by this close or an earlier one, so a trigger recorded later does not
 * rewrite how an earlier payment is explained. A day-rate date is read from the settings and the
 * calendar as they stand.
 */
export async function loadCloseReport(supabase: ServerSupabase, period: Period): Promise<CloseReport> {
  const [daily, periodBonus, tasks, afternoons] = await Promise.all([
    loadDailyEntries(supabase, period),
    loadPeriodBonusEntries(supabase, period),
    loadTaskEntries(supabase, period),
    loadAfternoonEntries(supabase, period),
  ]);
  return aggregateReport(daily, periodBonus, tasks, afternoons);
}

/** Groups the entries per person, splitting each amount by bonus and carry-over. */
export function aggregateReport(
  daily: readonly DailyEntry[],
  periodBonus: readonly PeriodBonusEntry[],
  tasks: readonly TaskEntry[],
  afternoons: readonly AfternoonEntry[],
): CloseReport {
  const byEmployee = new Map<string, ReportRow>();
  const rowFor = (employeeId: string, person: Person): ReportRow => {
    const existing = byEmployee.get(employeeId);
    if (existing) return existing;
    const created: ReportRow = {
      employeeId,
      ...person,
      amounts: zero(),
      carryOver: zero(),
      total: 0,
      lines: [],
      periodBonusLines: [],
      taskLines: [],
      afternoonLines: [],
    };
    byEmployee.set(employeeId, created);
    return created;
  };
  const add = (row: ReportRow, bonus: keyof BonusAmounts, amount: number, carryOver: boolean) => {
    row.amounts[bonus] += amount;
    if (carryOver) row.carryOver[bonus] += amount;
    row.total += amount;
  };

  for (const { employeeId, person, ...line } of daily) {
    const row = rowFor(employeeId, person);
    add(row, line.scheme === "DAY_RATE" ? "dayRate" : "carding", line.amount, line.carryOver);
    row.lines.push(line);
  }
  for (const { employeeId, person, ...line } of periodBonus) {
    const row = rowFor(employeeId, person);
    add(row, line.bonus === "PRODUCTION" ? "production" : "compliance", line.amount, line.carryOver);
    row.periodBonusLines.push(line);
  }
  for (const { employeeId, person, ...line } of tasks) {
    const row = rowFor(employeeId, person);
    add(row, "tasks", line.amount, line.carryOver);
    row.taskLines.push(line);
  }
  for (const { employeeId, person, ...line } of afternoons) {
    const row = rowFor(employeeId, person);
    add(row, "afternoon", line.amount, line.carryOver);
    row.afternoonLines.push(line);
  }

  const rows = [...byEmployee.values()]
    .map((row) => ({
      ...row,
      lines: row.lines.sort((a, b) => a.date.localeCompare(b.date)),
      periodBonusLines: row.periodBonusLines.sort(
        (a, b) => Number(a.carryOver) - Number(b.carryOver) || b.bonus.localeCompare(a.bonus),
      ),
      taskLines: row.taskLines.sort((a, b) => a.date.localeCompare(b.date)),
      afternoonLines: row.afternoonLines.sort((a, b) => a.date.localeCompare(b.date)),
    }))
    .sort((a, b) => a.name.localeCompare(b.name, "es"));
  const amounts = zero();
  for (const row of rows) {
    for (const bonus of REPORT_BONUSES) amounts[bonus] += row.amounts[bonus];
  }

  return { rows, amounts, total: rows.reduce((sum, row) => sum + row.total, 0) };
}

function zero(): BonusAmounts {
  return { carding: 0, dayRate: 0, production: 0, compliance: 0, tasks: 0, afternoon: 0 };
}

export function personOf(employee: { first_name: string; last_name: string; national_id: string | null } | null): Person {
  return { name: employee ? fullName(employee) : "", nationalId: employee?.national_id ?? null };
}

async function loadDailyEntries(supabase: ServerSupabase, period: Period): Promise<DailyEntry[]> {
  const settled = await fetchAllRows((first, last) =>
    supabase
      .from("assignments")
      .select("date, employee_id, position_id, settled_amount, employees(first_name, last_name, national_id)")
      .eq("settled_in_period_id", period.id)
      .order("id")
      .range(first, last),
  );
  const dates = [...new Set(settled.map((row) => row.date))].sort();

  const [positions, periods, settledOnDates, versions, calendar] = await Promise.all([
    supabase.from("positions").select("id, name, triggers_equal_share"),
    supabase.from("periods").select("id, closed_at").eq("status", "CLOSED"),
    dates.length
      ? fetchAllRows((first, last) =>
          supabase
            .from("assignments")
            .select("date, position_id, settled_in_period_id, settled_amount")
            .in("date", dates)
            .not("settled_in_period_id", "is", null)
            .order("id")
            .range(first, last),
        )
      : [],
    loadSettingsVersions(supabase),
    loadCalendar(supabase, dates[0] ?? period.start_date, dates.at(-1) ?? period.end_date),
  ]);
  const positionsById = new Map(orThrow(positions).map((position) => [position.id, position]));
  const closedAt = new Map(orThrow(periods).map((closed) => [closed.id, closed.closed_at ?? ""]));
  const thisClose = period.closed_at ?? "";

  // A trigger the line settled at zero did not earn the line, so it did not set the scheme: a late
  // day, a bonus task or an afternoon (docs/DOMAIN.md §5e, case 35).
  const equalShareDates = new Set(
    settledOnDates
      .filter(
        (row) =>
          positionsById.get(row.position_id)?.triggers_equal_share &&
          (row.settled_amount ?? 0) > 0 &&
          (closedAt.get(row.settled_in_period_id ?? "") ?? "") <= thisClose,
      )
      .map((row) => row.date),
  );

  const schemeOn = (date: IsoDate): BonusScheme => {
    const settings = findSettingsInForce(date, versions);
    if (settings && dayRateOn(date, settings, calendar.get(date))) return "DAY_RATE";
    return equalShareDates.has(date) ? "EQUAL_SHARE" : "POSITION_RATE";
  };

  return settled.map((row) => ({
    employeeId: row.employee_id,
    person: personOf(row.employees),
    date: row.date,
    positionName: positionsById.get(row.position_id)?.name ?? "",
    scheme: schemeOn(row.date),
    amount: row.settled_amount ?? 0,
    carryOver: row.date < period.start_date,
  }));
}

async function loadTaskEntries(supabase: ServerSupabase, period: Period): Promise<TaskEntry[]> {
  const rows = orThrow(
    await supabase
      .from("bonus_task_settlements")
      .select("employee_id, date, amount, bonus_tasks(name), employees(first_name, last_name, national_id)")
      .eq("period_id", period.id)
      .is("deleted_at", null),
  );
  return rows.map((row) => ({
    employeeId: row.employee_id,
    person: personOf(row.employees),
    date: row.date,
    taskName: row.bonus_tasks?.name ?? "",
    amount: row.amount,
    carryOver: row.date < period.start_date,
  }));
}

async function loadAfternoonEntries(supabase: ServerSupabase, period: Period): Promise<AfternoonEntry[]> {
  const rows = orThrow(
    await supabase
      .from("afternoon_settlements")
      .select("employee_id, date, amount, assignments(positions(name)), employees(first_name, last_name, national_id)")
      .eq("period_id", period.id)
      .is("deleted_at", null),
  );
  return rows.map((row) => ({
    employeeId: row.employee_id,
    person: personOf(row.employees),
    date: row.date,
    positionName: row.assignments?.positions?.name ?? "",
    amount: row.amount,
    carryOver: row.date < period.start_date,
  }));
}

async function loadPeriodBonusEntries(supabase: ServerSupabase, period: Period): Promise<PeriodBonusEntry[]> {
  const rows = orThrow(
    await supabase
      .from("period_bonus_settlements")
      .select(
        "employee_id, bonus, days, strikes, reprimanded, amount, origin_period_id, origin:periods!origin_period_id(name, working_days), employees(first_name, last_name, national_id)",
      )
      .eq("period_id", period.id)
      .is("deleted_at", null),
  );
  return rows.flatMap((row) =>
    isPeriodBonusKind(row.bonus)
      ? [
          {
            employeeId: row.employee_id,
            person: personOf(row.employees),
            bonus: row.bonus,
            originName: row.origin?.name ?? "",
            carryOver: row.origin_period_id !== period.id,
            days: row.days,
            workingDays: row.origin?.working_days ?? null,
            strikes: row.strikes,
            reprimanded: row.reprimanded,
            amount: row.amount,
          },
        ]
      : [],
  );
}
