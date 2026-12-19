"use client";

import { useState } from "react";
import type { Shift } from "@/domain/bonus/types";
import { usePendingWrites, type Outcome } from "./usePendingWrites";

/**
 * A cell's new state. A mark or shift left out keeps what is stored: only the incomplete-day, task
 * and position buttons send them. The database clears the notice with the late mark, and every mark and task on an absence.
 */
export type CellState = {
  positionId: string | null;
  note: string | null;
  late?: boolean;
  lateNotified?: boolean;
  leftEarly?: boolean;
  /** Null removes the task. */
  bonusTaskId?: string | null;
  /** Left out keeps the stored shift; a new cell is a morning. */
  shift?: Shift;
};
export type WriteStatus = "IDLE" | "SAVING" | "QUEUED" | Outcome;

/**
 * Writes one cell of the day grid through the pending-writes queue: saved on the device first,
 * then sent. `pendingCell` is the newest queued state of this cell, so an edit made without
 * signal is still shown after a reload. A mark or task write leaves the shift out, so
 * `pendingShift` is the newest queued shift rather than the newest operation's.
 */
export function useAssignmentWriter(date: string, employeeId: string) {
  const { enqueue, pending, outcomes, sending } = usePendingWrites();
  const [opId, setOpId] = useState<string | null>(null);

  const queued = pending.filter((operation) => operation.date === date && operation.employeeId === employeeId);
  const pendingCell: CellState | null = queued.at(-1) ?? null;
  const pendingShift = queued.findLast((operation) => operation.shift !== undefined)?.shift;

  const status: WriteStatus = !opId
    ? "IDLE"
    : (outcomes.get(opId) ??
      (pending.some((operation) => operation.opId === opId) && !sending ? "QUEUED" : "SAVING"));

  async function write(cell: CellState): Promise<void> {
    setOpId(await enqueue({ date, employeeId, ...cell }));
  }

  return { status, write, pendingCell, pendingShift };
}

export function isFailure(status: WriteStatus): boolean {
  return status === "SETTLED" || status === "ONE_POSITION_PER_DAY";
}
