import Link from "next/link";
import type { ReactNode } from "react";
import { anomaliesCopy } from "@/copy/anomalies";
import { sheetCopy } from "@/copy/sheet";
import { addDays, formatDayMonth } from "@/utils/chileDate";
import { LateIcon, LeftEarlyIcon, MismatchIcon } from "./MarkIcons";
import { RangeLink } from "./RangeLink";
import { sheetPath, type SheetParams } from "./paths";
import type { SheetRange, SheetRanges, SheetWeek } from "./sheetRange";
import styles from "./SheetView.module.css";

type SheetViewProps = {
  ranges: SheetRanges;
  week: SheetWeek;
  params: SheetParams;
  /** The period before an upcoming range, named in "created when … closes". */
  previousName: string | null;
  anomalousDateCount: number;
  /** HR and the admin move the open period's end; the supervisor does not. */
  canChangeEnd: boolean;
  /** The active tasks with a colour of their own, each listed by name beside its colour. */
  taskColors: readonly { id: string; name: string; color: string }[];
  /** The afternoon shift's colour, listed beside the tasks'. */
  afternoonColor: string;
  grid: ReactNode;
};

/** Editable on arrival, like the day view: every change is recorded in the cell's history. */
export function SheetView(props: SheetViewProps) {
  const { ranges, week, params, previousName, anomalousDateCount, canChangeEnd, taskColors, grid } = props;
  const { current } = ranges;
  const atRange = (start: string) => sheetPath({ start });

  return (
    <main className={styles.page}>
      <div className={styles.top}>
        <div className={styles.period}>
          <StepLink href={ranges.previousStart ? atRange(ranges.previousStart) : null} label={sheetCopy.previousPeriod}>
            ←
          </StepLink>
          <div>
            <h1 className={styles.title}>{current.name}</h1>
            <p className={styles.subtitle}>
              {sheetCopy.range(formatDayMonth(current.start), formatDayMonth(current.end))} · {statusOf(current, previousName)}
              {current.endMovable && canChangeEnd && (
                <>
                  {" · "}
                  <Link href={sheetPath({ ...params, date: null, endPanel: true })} scroll={false}>
                    {sheetCopy.changeEnd}
                  </Link>
                </>
              )}
            </p>
          </div>
          <StepLink href={ranges.nextStart ? atRange(ranges.nextStart) : null} label={sheetCopy.nextPeriod}>
            →
          </StepLink>
        </div>
        <Link href="/avisos" className={styles.anomalies} data-some={anomalousDateCount > 0 || undefined}>
          {anomaliesCopy.link(anomalousDateCount)}
        </Link>
      </div>

      <div className={styles.toolbar}>
        <p className={styles.notice}>{sheetCopy.saveNotice}</p>
        <RangeLink className={styles.rangeLink} />
      </div>

      <ul className={styles.legend}>
        <li data-tone="LINE">{sheetCopy.legendLine}</li>
        <li data-tone="TRIGGER">{sheetCopy.legendTrigger}</li>
        <li data-tone="OTHER">{sheetCopy.legendOther}</li>
        <li data-tone="ABSENCE">{sheetCopy.legendAbsence}</li>
        {taskColors.map((task) => (
          <li key={task.id} data-tone="TASK">
            <span className={styles.swatch} style={{ background: task.color }} />
            {task.name}
          </li>
        ))}
        <li data-tone="TASK">
          <span className={styles.swatch} style={{ background: props.afternoonColor }} />
          {sheetCopy.afternoonTitle}
        </li>
        <li data-tone="DUPLICATED">{sheetCopy.legendDuplicated}</li>
        <li data-tone="SATURDAY">{sheetCopy.legendSaturday}</li>
        <li data-tone="REST">{sheetCopy.legendRestDay}</li>
        <li data-tone="MARK">
          <LateIcon size={13} />
          {sheetCopy.legendLate}
        </li>
        <li data-tone="MARK">
          <LeftEarlyIcon size={13} />
          {sheetCopy.legendLeftEarly}
        </li>
        <li data-tone="MISMATCH">
          <MismatchIcon size={13} />
          {sheetCopy.legendMismatch}
        </li>
      </ul>

      <nav className={styles.weekNav}>
        <StepLink href={week.previous ? sheetPath({ ...params, week: week.previous }) : null} label={sheetCopy.previousWeek}>
          ←
        </StepLink>
        <span className={styles.weekLabel}>
          {sheetCopy.weekRange(formatDayMonth(week.start), formatDayMonth(addDays(week.start, 6)))}
        </span>
        <StepLink href={week.next ? sheetPath({ ...params, week: week.next }) : null} label={sheetCopy.nextWeek}>
          →
        </StepLink>
      </nav>

      {grid}
      <p className={styles.hint}>{sheetCopy.hint}</p>
    </main>
  );
}

function statusOf(range: SheetRange, previousName: string | null): string {
  if (range.period) return range.period.status === "CLOSED" ? sheetCopy.closed : sheetCopy.open;
  return previousName ? sheetCopy.upcoming(previousName) : sheetCopy.upcomingFirst;
}

function StepLink({ href, label, children }: { href: string | null; label: string; children: ReactNode }) {
  if (!href) return <span className={styles.step} aria-hidden="true" data-disabled />;
  return (
    <Link href={href} scroll={false} className={styles.step} aria-label={label}>
      {children}
    </Link>
  );
}
