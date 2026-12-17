import { dayCopy } from "@/copy/day";
import type { Database } from "@/types/database";

type Shift = Database["public"]["Enums"]["shift"];

type Movement = {
  previous_position_id: string | null;
  new_position_id: string | null;
  previous_late: boolean | null;
  new_late: boolean | null;
  previous_late_notified: boolean | null;
  new_late_notified: boolean | null;
  previous_left_early: boolean | null;
  new_left_early: boolean | null;
  previous_bonus_task_id: string | null;
  new_bonus_task_id: string | null;
  /** Null on rows from before the shift was recorded; left out where the history is not read with it. */
  previous_shift?: Shift | null;
  new_shift?: Shift | null;
};

/**
 * One history row in words: the position it moved from and to, or, when the position stayed and
 * only a mark, the task or the shift changed, that change. Rows from before a mark was recorded carry
 * nulls for it.
 */
export function describeMovement(
  movement: Movement,
  positionName: (id: string | null) => string,
  taskName: (id: string) => string,
): string {
  if (movement.previous_position_id === movement.new_position_id) {
    const changes = [...shiftChanges(movement), ...markChanges(movement), ...taskChanges(movement, taskName)];
    if (changes.length > 0) return changes.join(" · ");
  }
  const arrow = `${positionName(movement.previous_position_id)} → ${positionName(movement.new_position_id)}`;
  const suffixes = [
    shiftSuffix(movement),
    movement.new_late && dayCopy.lateSuffix,
    movement.new_left_early && dayCopy.leftEarlySuffix,
    movement.new_bonus_task_id && dayCopy.bonusTaskSuffix(taskName(movement.new_bonus_task_id)),
  ];
  return [arrow, ...suffixes.filter((suffix) => typeof suffix === "string")].join(" ");
}

function shiftChanges({ previous_shift: before, new_shift: now }: Movement): string[] {
  if (!before || !now || before === now) return [];
  return [dayCopy.movedToShift[now]];
}

/** A morning is the default and goes unsaid, unless the cell was an afternoon before. */
function shiftSuffix({ previous_shift: before, new_shift: now }: Movement): string | null {
  if (now === "AFTERNOON") return dayCopy.shiftSuffix.AFTERNOON;
  return now === "MORNING" && before === "AFTERNOON" ? dayCopy.shiftSuffix.MORNING : null;
}

function taskChanges(movement: Movement, taskName: (id: string) => string): string[] {
  const { previous_bonus_task_id: before, new_bonus_task_id: now } = movement;
  if (before === now) return [];
  if (now) return [dayCopy.markedBonusTask(taskName(now))];
  return before ? [dayCopy.unmarkedBonusTask(taskName(before))] : [];
}

function markChanges(movement: Movement): string[] {
  const changes: string[] = [];
  const { previous_late: wasLate, new_late: isLate } = movement;
  if (wasLate !== null && isLate !== null) {
    const noticeChanged = movement.previous_late_notified !== movement.new_late_notified;
    if (isLate && (!wasLate || noticeChanged)) changes.push(dayCopy.markedLate(movement.new_late_notified));
    if (wasLate && !isLate) changes.push(dayCopy.unmarkedLate);
  }
  const { previous_left_early: leftEarlyBefore, new_left_early: leftEarlyNow } = movement;
  if (leftEarlyBefore !== null && leftEarlyNow !== null && leftEarlyBefore !== leftEarlyNow) {
    changes.push(leftEarlyNow ? dayCopy.markedLeftEarly : dayCopy.unmarkedLeftEarly);
  }
  return changes;
}
