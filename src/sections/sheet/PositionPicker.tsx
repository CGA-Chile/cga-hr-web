"use client";

import { useState } from "react";
import { dayCopy } from "@/copy/day";
import { sheetCopy } from "@/copy/sheet";
import type { Shift } from "@/domain/bonus/types";
import { isFailure, useAssignmentWriter } from "@/hooks/useAssignmentWriter";
import type { PositionGroup } from "../day/positionGroups";
import styles from "./SheetPanels.module.css";

type PositionPickerProps = {
  date: string;
  employeeId: string;
  positionId: string | null;
  shift: Shift;
  note: string | null;
  groups: readonly PositionGroup[];
  /** The afternoon shift's colour on the sheet. */
  afternoonColor: string;
};

type Choice = { positionId: string | null; shift: Shift };

/**
 * The catalogue as buttons, grouped like the day view's picker, and under it the same work
 * positions for the afternoon, folded. The first list writes a morning, the second an afternoon.
 * Choosing saves through the same queue as every other edit; nothing asks for confirmation.
 */
export function PositionPicker(props: PositionPickerProps) {
  const { date, employeeId, note, groups } = props;
  const [picked, setPicked] = useState<Choice | null>(null);
  const { status, write, pendingCell, pendingShift } = useAssignmentWriter(date, employeeId);
  const stored: Choice = { positionId: props.positionId, shift: props.shift };
  const queued: Choice | null = pendingCell && {
    positionId: pendingCell.positionId,
    shift: pendingShift ?? stored.shift,
  };
  const shown = isFailure(status) ? stored : (picked ?? queued ?? stored);

  const choose = (positionId: string | null, shift: Shift) => {
    setPicked({ positionId, shift });
    void write({ positionId, note, shift });
  };

  return (
    <div className={styles.picker}>
      <PositionOptions
        groups={groups}
        selected={shown.shift === "MORNING" || shown.positionId === null ? shown.positionId : undefined}
        onChoose={(id) => choose(id, "MORNING")}
      />
      <AfternoonOptions
        groups={groups}
        selected={shown.shift === "AFTERNOON" ? (shown.positionId ?? undefined) : undefined}
        onChoose={(id) => choose(id, "AFTERNOON")}
        initiallyOpen={props.shift === "AFTERNOON"}
        color={props.afternoonColor}
      />
      {status !== "IDLE" && (
        <p role="status" className={styles.status} data-status={status}>
          {dayCopy.writeStatus[status]}
        </p>
      )}
    </div>
  );
}

type PositionOptionsProps = {
  groups: readonly PositionGroup[];
  /** Null is «Vaciar»; undefined is nothing chosen yet. */
  selected: string | null | undefined;
  onChoose: (positionId: string | null) => void;
  /** False leaves «Vaciar» out. */
  clearable?: boolean;
};

/** The catalogue as buttons, grouped, with «Vaciar» last. Shared by a single cell and a range. */
export function PositionOptions({ groups, selected, onChoose, clearable = true }: PositionOptionsProps) {
  return (
    <>
      {groups.map((group) => (
        <fieldset key={group.key} className={styles.group}>
          <legend className={styles.groupLabel}>{dayCopy.positionGroups[group.key]}</legend>
          <div className={styles.options}>
            {group.positions.map((position) => (
              <button
                key={position.id}
                type="button"
                aria-pressed={selected === position.id}
                onClick={() => onChoose(position.id)}
                className={styles.option}
              >
                {position.name}
              </button>
            ))}
          </div>
        </fieldset>
      ))}
      {clearable && (
        <div className={styles.options}>
          <button type="button" aria-pressed={selected === null} onClick={() => onChoose(null)} className={styles.option}>
            {sheetCopy.clearPosition}
          </button>
        </div>
      )}
    </>
  );
}

type AfternoonOptionsProps = {
  groups: readonly PositionGroup[];
  /** The position chosen in the afternoon; undefined when the choice is a morning or none. */
  selected: string | undefined;
  onChoose: (positionId: string) => void;
  /** Opens by itself when the cell or the range is already an afternoon. */
  initiallyOpen: boolean;
  /** The afternoon's colour on the sheet, so the section reads like the cell it will paint. */
  color: string;
};

/**
 * The same work positions, for the afternoon shift, folded: almost every assignment is a morning,
 * and that path must carry no extra noise (docs/DOMAIN.md §8.0). An absence has no shift and the
 * database would store it as a morning, so absences and «Vaciar» stay in the morning list.
 */
export function AfternoonOptions({ groups, selected, onChoose, initiallyOpen, color }: AfternoonOptionsProps) {
  // Read once: the user folds and unfolds it from there, and a save does not fold it back.
  const [open] = useState(initiallyOpen);
  return (
    <details className={styles.shift} open={open}>
      <summary className={styles.shiftSummary}>
        <span className={styles.taskColor} style={{ background: color }} />
        {sheetCopy.afternoonTitle}
      </summary>
      <div className={styles.picker}>
        <p className={styles.muted}>{sheetCopy.afternoonHint}</p>
        <PositionOptions
          groups={groups.filter((group) => group.key !== "ABSENCE")}
          selected={selected}
          onChoose={(id) => id && onChoose(id)}
          clearable={false}
        />
      </div>
    </details>
  );
}
