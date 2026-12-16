import Link from "next/link";
import { adminCopy } from "@/copy/admin";
import { formatLongDate } from "@/utils/chileDate";
import { formatPesos } from "@/utils/money";
import { EmployeeActiveToggle } from "./EmployeeActiveToggle";
import type { BonusTask } from "../day/queries";
import type { AdminEmployee, AdminPosition, RateVersion } from "./queries";
import styles from "./Admin.module.css";

export function EmployeesTable({ employees, editHref }: { employees: readonly AdminEmployee[]; editHref: (id: string) => string }) {
  const copy = adminCopy.employees;
  return (
    <table className={styles.table}>
      <thead>
        <tr>
          <th scope="col">{copy.firstName}</th>
          <th scope="col">{copy.nationalId}</th>
          <th scope="col">{copy.active}</th>
          <th scope="col" />
        </tr>
      </thead>
      <tbody>
        {employees.map((employee) => {
          const name = `${employee.first_name} ${employee.last_name}`;
          return (
            <tr key={employee.id}>
              <td>{name}</td>
              <td>{employee.national_id ?? "—"}</td>
              <td className={employee.active ? undefined : styles.muted}>{employee.active ? copy.active : copy.inactive}</td>
              <td>
                <div className={styles.actions}>
                  <Link href={editHref(employee.id)} scroll={false} className={styles.link}>
                    {adminCopy.edit}
                  </Link>
                  <EmployeeActiveToggle id={employee.id} name={name} active={employee.active} />
                </div>
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

export function PositionsTable({ positions, editHref }: { positions: readonly AdminPosition[]; editHref: (id: string) => string }) {
  const copy = adminCopy.positions;
  const yesNo = (value: boolean) => (value ? copy.yes : copy.no);
  return (
    <table className={styles.table}>
      <thead>
        <tr>
          <th scope="col">{copy.displayOrder}</th>
          <th scope="col">{copy.name}</th>
          <th scope="col">{copy.code}</th>
          <th scope="col">{copy.abbreviation}</th>
          <th scope="col">{copy.type}</th>
          <th scope="col">{copy.bonusEligible}</th>
          <th scope="col">{copy.triggersEqualShare}</th>
          <th scope="col">{copy.productionBonusShort}</th>
          <th scope="col">{copy.complianceBonusShort}</th>
          <th scope="col">{copy.complianceStrikeShort}</th>
          <th scope="col">{copy.active}</th>
          <th scope="col" />
        </tr>
      </thead>
      <tbody>
        {positions.map((position) => (
          <tr key={position.id} className={position.active ? undefined : styles.muted}>
            <td>{position.display_order}</td>
            <td>{position.name}</td>
            <td>{position.code}</td>
            <td>{position.abbreviation}</td>
            <td>{position.type === "ABSENCE" ? copy.types.ABSENCE : copy.types.WORK}</td>
            <td>{yesNo(position.bonus_eligible)}</td>
            <td>{yesNo(position.triggers_equal_share)}</td>
            <td>{yesNo(position.production_bonus)}</td>
            <td>{yesNo(position.compliance_bonus)}</td>
            <td>{yesNo(position.compliance_strike)}</td>
            <td>{yesNo(position.active)}</td>
            <td className={styles.actions}>
              <Link href={editHref(position.id)} scroll={false} className={styles.link}>
                {adminCopy.edit}
              </Link>
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

type BonusTasksTableProps = {
  tasks: readonly BonusTask[];
  /** The amount in the current rate version, or null when there is none. */
  currentAmount: (id: string) => number | null;
  editHref: (id: string) => string;
};

export function BonusTasksTable({ tasks, currentAmount, editHref }: BonusTasksTableProps) {
  const copy = adminCopy.tasks;
  return (
    <table className={styles.table}>
      <thead>
        <tr>
          <th scope="col">{copy.name}</th>
          <th scope="col">{copy.currentAmount}</th>
          <th scope="col">{copy.color}</th>
          <th scope="col">{copy.active}</th>
          <th scope="col" />
        </tr>
      </thead>
      <tbody>
        {tasks.map((task) => {
          const amount = currentAmount(task.id);
          return (
            <tr key={task.id} className={task.active ? undefined : styles.muted}>
              <td>{task.name}</td>
              <td>{amount === null ? "—" : formatPesos(amount)}</td>
              <td>
                {task.color ? (
                  <span className={styles.swatch} style={{ background: task.color }} title={task.color} />
                ) : (
                  copy.noColor
                )}
              </td>
              <td>{task.active ? copy.yes : copy.no}</td>
              <td className={styles.actions}>
                <Link href={editHref(task.id)} scroll={false} className={styles.link}>
                  {adminCopy.edit}
                </Link>
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

type RateVersionsProps = {
  versions: readonly RateVersion[];
  positionName: (id: string) => string;
  taskName: (id: string) => string;
};

export function RateVersions({ versions, positionName, taskName }: RateVersionsProps) {
  const copy = adminCopy.rates;
  return (
    <>
      {versions.map((version) => (
        <section key={version.id} className={styles.version} data-current={version.effective_to === null || undefined}>
          <div className={styles.versionHeader}>
            <span>
              {copy.range(
                formatLongDate(version.effective_from),
                version.effective_to ? formatLongDate(version.effective_to) : null,
              )}
            </span>
            {version.effective_to === null && <span className={styles.tag}>{copy.current}</span>}
          </div>
          <table className={styles.table}>
            <tbody>
              {version.rates.map((rate) => (
                <tr key={rate.position_id}>
                  <td>{positionName(rate.position_id)}</td>
                  <td>{formatPesos(rate.amount)}</td>
                </tr>
              ))}
              {version.taskRates.map((rate) => (
                <tr key={rate.bonus_task_id}>
                  <td>{copy.taskRateFor(taskName(rate.bonus_task_id))}</td>
                  <td>{formatPesos(rate.amount)}</td>
                </tr>
              ))}
              {version.afternoon_rate !== null && (
                <tr>
                  <td>{copy.afternoonRate}</td>
                  <td>{formatPesos(version.afternoon_rate)}</td>
                </tr>
              )}
              <tr>
                <td>{copy.dailyCap}</td>
                <td>{formatPesos(version.daily_cap)}</td>
              </tr>
              <tr>
                <td>{copy.maxAmountPerPerson}</td>
                <td>{formatPesos(version.max_amount_per_person)}</td>
              </tr>
              {version.saturday_day_rate !== null && (
                <tr>
                  <td>{copy.saturdayDayRate}</td>
                  <td>{formatPesos(version.saturday_day_rate)}</td>
                </tr>
              )}
              {version.sunday_day_rate !== null && (
                <tr>
                  <td>{copy.sundayDayRate}</td>
                  <td>{formatPesos(version.sunday_day_rate)}</td>
                </tr>
              )}
              {version.holiday_day_rate !== null && (
                <tr>
                  <td>{copy.holidayDayRate}</td>
                  <td>{formatPesos(version.holiday_day_rate)}</td>
                </tr>
              )}
              {version.production_amount !== null && (
                <tr>
                  <td>{copy.productionAmount}</td>
                  <td>{formatPesos(version.production_amount)}</td>
                </tr>
              )}
              {version.compliance_amount !== null && (
                <tr>
                  <td>{copy.complianceAmount}</td>
                  <td>{formatPesos(version.compliance_amount)}</td>
                </tr>
              )}
              {version.strike_deduction !== null && (
                <tr>
                  <td>{copy.strikeDeduction}</td>
                  <td>{formatPesos(version.strike_deduction)}</td>
                </tr>
              )}
              {version.strike_limit !== null && (
                <tr>
                  <td>{copy.strikeLimit}</td>
                  <td>{version.strike_limit}</td>
                </tr>
              )}
            </tbody>
          </table>
        </section>
      ))}
    </>
  );
}
