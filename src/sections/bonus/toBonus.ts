import type { BonusAssignment, BonusPosition, Shift } from "@/domain/bonus/types";

type PositionFlags = { id: string; bonus_eligible: boolean; triggers_equal_share: boolean; type: string };
type AssignmentMarks = {
  employee_id: string;
  position_id: string;
  late: boolean;
  left_early: boolean;
  bonus_task_id: string | null;
  shift: Shift;
};

export function toBonusPosition(row: PositionFlags): BonusPosition {
  return {
    id: row.id,
    bonusEligible: row.bonus_eligible,
    triggersEqualShare: row.triggers_equal_share,
    absence: row.type === "ABSENCE",
  };
}

/** An assignment row as the calculation sees it: who, where, whether the day was complete, its task and its shift. */
export function toBonusAssignment(row: AssignmentMarks): BonusAssignment {
  return {
    employeeId: row.employee_id,
    positionId: row.position_id,
    late: row.late,
    leftEarly: row.left_early,
    bonusTaskId: row.bonus_task_id,
    shift: row.shift,
  };
}
