import { randomUUID } from "node:crypto";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { isWorkingDay } from "@/domain/bonus/dayRate";
import { addDays, weekdayOf } from "@/utils/chileDate";
import {
  appendPeriod,
  createEmployee,
  createPosition,
  service,
  signInAs,
  uniqueDate,
  unwrap,
  type Client,
  type TestPeriod,
} from "./support";

type Shift = "MORNING" | "AFTERNOON";

let admin: Client;
let editor: Client;
let supervisor: Client;

beforeAll(async () => {
  ({ client: admin } = await signInAs("admin"));
  ({ client: editor } = await signInAs("editor"));
  ({ client: supervisor } = await signInAs("supervisor"));
});

// Every close in this file, and in every other file, names exactly what is owed. An afternoon or a
// task one test leaves owed would fail the next close, so each test leaves none.
afterEach(async () => {
  const afternoons = unwrap(await service.from("afternoon_owed_days").select("assignment_id"));
  const tasks = unwrap(await service.from("bonus_task_owed_days").select("assignment_id"));
  const ids = [...afternoons, ...tasks].flatMap((day) => (day.assignment_id ? [day.assignment_id] : []));
  if (ids.length === 0) return;
  const { error } = await service.from("assignments").update({ deleted_at: new Date().toISOString() }).in("id", ids);
  if (error) throw error;
});

type Arranged = { date: string; positionId: string; shift?: Shift; employeeId?: string; bonusTaskId?: string };

async function arrange({ date, positionId, shift, employeeId, bonusTaskId }: Arranged) {
  return unwrap(
    await service
      .from("assignments")
      .insert({
        date,
        employee_id: employeeId ?? (await createEmployee()),
        position_id: positionId,
        shift,
        bonus_task_id: bonusTaskId,
      })
      .select("id, date, employee_id, position_id")
      .single(),
  );
}

async function cell(date: string, employeeId: string) {
  return unwrap(
    await service
      .from("assignments")
      .select("position_id, shift, late, bonus_task_id")
      .eq("date", date)
      .eq("employee_id", employeeId)
      .is("deleted_at", null)
      .single(),
  );
}

function write(client: Client, date: string, employeeId: string, positionId: string, extra: object = {}) {
  return client.rpc("apply_assignment_operation", {
    p_op_id: randomUUID(),
    p_date: date,
    p_employee_id: employeeId,
    p_position_id: positionId,
    ...extra,
  });
}

async function owedAfternoon(assignmentId: string) {
  return unwrap(await service.from("afternoon_owed_days").select("assignment_id, paid_amount").eq("assignment_id", assignmentId));
}

/** A working day inside the period: a weekend would be a day-rate date under some other file's version. */
function workingDayIn(period: TestPeriod): string {
  let date = period.dateInside;
  while (!isWorkingDay(date, undefined)) date = addDays(date, 1);
  return date;
}

function saturdayIn(period: TestPeriod): string {
  let date = period.dateInside;
  while (weekdayOf(date) !== 6) date = addDays(date, 1);
  return date;
}

type Settlement = { assignment_id: string; amount: number };

/**
 * Closes with the carding settlements the database expects, at zero, plus the afternoons given.
 * `skipLine` leaves assignments out of the line's settlements, to see the line's own check refuse.
 */
async function closeWith(period: TestPeriod, afternoons: Settlement[] | undefined, skipLine: string[] = []) {
  const unsettled = unwrap(
    await service
      .from("assignments")
      .select("id, position_id, positions!inner(bonus_eligible)")
      .is("settled_in_period_id", null)
      .is("deleted_at", null)
      .lte("date", period.endDate)
      .eq("positions.bonus_eligible", true),
  );
  return admin.rpc("close_period", {
    p_period_id: period.id,
    p_next_name: `Next ${period.endDate}`,
    p_next_end: addDays(period.endDate, 30),
    p_settlements: unsettled
      .filter((row) => !skipLine.includes(row.id))
      .map((row) => ({ assignment_id: row.id, position_id: row.position_id, amount: 0 })),
    p_afternoon_settlements: afternoons,
  });
}

describe("apply_assignment_operation writes the shift", () => {
  it("writes an afternoon, keeps it on a write about anything else, and puts the morning back on request", async () => {
    const [date, employee, position] = [uniqueDate(), await createEmployee(), await createPosition()];

    expect((await write(editor, date, employee, position, { p_shift: "AFTERNOON" })).error).toBeNull();
    expect((await cell(date, employee)).shift).toBe("AFTERNOON");

    expect((await write(editor, date, employee, position, { p_late: true })).error).toBeNull();
    expect(await cell(date, employee)).toMatchObject({ shift: "AFTERNOON", late: true });

    expect((await write(editor, date, employee, position, { p_shift: "MORNING" })).error).toBeNull();
    expect(await cell(date, employee)).toMatchObject({ shift: "MORNING", late: true });
  });

  it("writes a morning on a new cell that names no shift", async () => {
    const [date, employee] = [uniqueDate(), await createEmployee()];

    expect((await write(editor, date, employee, await createPosition())).error).toBeNull();
    expect((await cell(date, employee)).shift).toBe("MORNING");
  });

  it("stores an absence asked for in the afternoon as a morning, which is owed nothing (case 43)", async () => {
    const [date, employee, absence] = [uniqueDate(), await createEmployee(), await createPosition({ absence: true })];

    expect((await write(editor, date, employee, absence, { p_shift: "AFTERNOON" })).error).toBeNull();
    expect((await cell(date, employee)).shift).toBe("MORNING");
    expect(unwrap(await service.from("afternoon_owed_days").select("assignment_id").eq("employee_id", employee))).toEqual([]);
  });

  it("turns a stored afternoon into a morning when the cell becomes an absence", async () => {
    const [date, employee] = [uniqueDate(), await createEmployee()];
    expect((await write(editor, date, employee, await createPosition(), { p_shift: "AFTERNOON" })).error).toBeNull();

    expect((await write(editor, date, employee, await createPosition({ absence: true }))).error).toBeNull();
    expect((await cell(date, employee)).shift).toBe("MORNING");
  });
});

describe("apply_assignment_range writes the shift", () => {
  async function range(employeeId: string, dates: string[], positionId: string, shift?: Shift) {
    return unwrap(
      await editor.rpc("apply_assignment_range", {
        p_employee_id: employeeId,
        p_dates: dates,
        p_position_id: positionId,
        p_shift: shift,
      }),
    );
  }

  it("gives every date the shift asked for, and answers the shift each changed date held", async () => {
    const first = uniqueDate();
    const dates = [first, addDays(first, 1), addDays(first, 2)];
    const [employee, acm, bodega] = [await createEmployee(), await createPosition(), await createPosition()];
    await arrange({ date: dates[0], positionId: acm, employeeId: employee });
    await arrange({ date: dates[1], positionId: bodega, employeeId: employee, shift: "AFTERNOON" });

    const changed = await range(employee, dates, acm, "AFTERNOON");

    expect(changed.map((day) => [day.changed_date, day.previous_position_id, day.previous_shift])).toEqual([
      [dates[0], acm, "MORNING"],
      [dates[1], bodega, "AFTERNOON"],
      [dates[2], null, null],
    ]);
    for (const date of dates) expect(await cell(date, employee)).toMatchObject({ position_id: acm, shift: "AFTERNOON" });
  });

  it("writes a morning when no shift is named, which changes a date held in the afternoon", async () => {
    const date = uniqueDate();
    const [employee, acm] = [await createEmployee(), await createPosition()];
    await arrange({ date, positionId: acm, employeeId: employee, shift: "AFTERNOON" });

    const changed = await range(employee, [date], acm);

    expect(changed.map((day) => day.previous_shift)).toEqual(["AFTERNOON"]);
    expect((await cell(date, employee)).shift).toBe("MORNING");
  });

  it("leaves a date already on that position and that shift as it was", async () => {
    const date = uniqueDate();
    const [employee, acm] = [await createEmployee(), await createPosition()];
    await arrange({ date, positionId: acm, employeeId: employee, shift: "AFTERNOON" });
    unwrap(await service.from("assignments").update({ late: true }).eq("date", date).eq("employee_id", employee).select("id"));

    expect(await range(employee, [date], acm, "AFTERNOON")).toEqual([]);
    expect(await cell(date, employee)).toMatchObject({ shift: "AFTERNOON", late: true });
  });

  it("replaces a date whose shift alone changes, marks and task included, and answers them for the undo", async () => {
    const date = uniqueDate();
    const [employee, acm] = [await createEmployee(), await createPosition()];
    const task = unwrap(await admin.rpc("create_bonus_task", { p_name: `Tarea ${randomUUID()}`, p_amount: 3_000 }));
    await arrange({ date, positionId: acm, employeeId: employee, bonusTaskId: task });
    unwrap(await service.from("assignments").update({ late: true, late_notified: true }).eq("date", date).eq("employee_id", employee).select("id"));

    const changed = await range(employee, [date], acm, "AFTERNOON");

    expect(changed).toEqual([
      {
        changed_date: date,
        previous_position_id: acm,
        previous_note: null,
        previous_late: true,
        previous_late_notified: true,
        previous_left_early: false,
        previous_bonus_task_id: task,
        previous_shift: "MORNING",
      },
    ]);
    expect(await cell(date, employee)).toEqual({ position_id: acm, shift: "AFTERNOON", late: false, bonus_task_id: null });
  });

  it("stores a range of absences asked for in the afternoon as mornings, and finds a stored absence the same", async () => {
    const first = uniqueDate();
    const dates = [first, addDays(first, 1)];
    const [employee, leave] = [await createEmployee(), await createPosition({ absence: true })];
    await arrange({ date: dates[0], positionId: leave, employeeId: employee });

    const changed = await range(employee, dates, leave, "AFTERNOON");

    expect(changed.map((day) => day.changed_date)).toEqual([dates[1]]);
    expect((await cell(dates[1], employee)).shift).toBe("MORNING");
  });
});

describe("afternoon_owed_days", () => {
  it("lists a live afternoon on a work position that no close has paid, with nothing paid yet", async () => {
    const afternoon = await arrange({ date: uniqueDate(), positionId: await createPosition({ bonusEligible: false }), shift: "AFTERNOON" });

    expect(await owedAfternoon(afternoon.id)).toEqual([{ assignment_id: afternoon.id, paid_amount: 0 }]);
  });

  it("leaves out a morning, a task holder, a deleted afternoon and an afternoon already settled", async () => {
    const position = await createPosition();
    const task = unwrap(await admin.rpc("create_bonus_task", { p_name: `Tarea ${randomUUID()}`, p_amount: 3_000 }));
    const morning = await arrange({ date: uniqueDate(), positionId: position });
    const withTask = await arrange({ date: uniqueDate(), positionId: position, shift: "AFTERNOON", bonusTaskId: task });
    const deleted = await arrange({ date: uniqueDate(), positionId: position, shift: "AFTERNOON" });
    await service.from("assignments").update({ deleted_at: new Date().toISOString() }).eq("id", deleted.id);
    const period = await appendPeriod("CLOSED", 31);
    const settled = await arrange({ date: period.dateInside, positionId: position, shift: "AFTERNOON" });
    unwrap(
      await service
        .from("afternoon_settlements")
        .insert({ period_id: period.id, assignment_id: settled.id, employee_id: settled.employee_id, date: settled.date, amount: 5_000 })
        .select("id"),
    );

    const ids = [morning.id, withTask.id, deleted.id, settled.id];
    expect(unwrap(await service.from("afternoon_owed_days").select("assignment_id").in("assignment_id", ids))).toEqual([]);
  });

  it("owes a day paid 4.000 in the morning and changed to an afternoon after the close, with what it paid (case 44)", async () => {
    const earlier = await appendPeriod("CLOSED", 31);
    const day = await arrange({ date: workingDayIn(earlier), positionId: await createPosition() });
    await service.from("assignments").update({ settled_in_period_id: earlier.id, settled_amount: 4_000 }).eq("id", day.id);

    expect((await write(admin, day.date, day.employee_id, day.position_id, { p_shift: "AFTERNOON" })).error).toBeNull();

    expect(await owedAfternoon(day.id)).toEqual([{ assignment_id: day.id, paid_amount: 4_000 }]);
    expect(unwrap(await service.from("review_items").select("period_id").eq("assignment_id", day.id))).toContainEqual({
      period_id: earlier.id,
    });
  });

  it("owes a Saturday paid a 6.000 day rate and changed to an afternoon after the close, with what it paid (case 45)", async () => {
    const earlier = await appendPeriod("CLOSED", 31);
    const day = await arrange({ date: saturdayIn(earlier), positionId: await createPosition({ bonusEligible: false }) });
    await service.from("assignments").update({ settled_in_period_id: earlier.id, settled_amount: 6_000 }).eq("id", day.id);

    expect((await write(admin, day.date, day.employee_id, day.position_id, { p_shift: "AFTERNOON" })).error).toBeNull();

    expect(await owedAfternoon(day.id)).toEqual([{ assignment_id: day.id, paid_amount: 6_000 }]);
    expect(unwrap(await service.from("review_items").select("period_id").eq("assignment_id", day.id))).toContainEqual({
      period_id: earlier.id,
    });
  });

  it("counts what a task settlement froze for the date, so the day is never paid twice", async () => {
    const task = unwrap(await admin.rpc("create_bonus_task", { p_name: `Tarea ${randomUUID()}`, p_amount: 3_000 }));
    const earlier = await appendPeriod("CLOSED", 31);
    const day = await arrange({ date: workingDayIn(earlier), positionId: await createPosition({ bonusEligible: false }), bonusTaskId: task });
    unwrap(
      await service
        .from("bonus_task_settlements")
        .insert({ period_id: earlier.id, assignment_id: day.id, employee_id: day.employee_id, date: day.date, bonus_task_id: task, amount: 3_000 })
        .select("id"),
    );

    await service.from("assignments").update({ bonus_task_id: null, shift: "AFTERNOON" }).eq("id", day.id);

    expect(await owedAfternoon(day.id)).toEqual([{ assignment_id: day.id, paid_amount: 3_000 }]);
  });
});

describe("bonus_task_owed_days", () => {
  it("counts what an afternoon settlement froze for the date", async () => {
    const task = unwrap(await admin.rpc("create_bonus_task", { p_name: `Tarea ${randomUUID()}`, p_amount: 6_000 }));
    const earlier = await appendPeriod("CLOSED", 31);
    const day = await arrange({ date: workingDayIn(earlier), positionId: await createPosition({ bonusEligible: false }), shift: "AFTERNOON" });
    unwrap(
      await service
        .from("afternoon_settlements")
        .insert({ period_id: earlier.id, assignment_id: day.id, employee_id: day.employee_id, date: day.date, amount: 5_000 })
        .select("id"),
    );

    await service.from("assignments").update({ bonus_task_id: task }).eq("id", day.id);

    const owed = unwrap(await service.from("bonus_task_owed_days").select("paid_amount").eq("assignment_id", day.id));
    expect(owed).toEqual([{ paid_amount: 5_000 }]);
  });
});

describe("close_period with afternoons", () => {
  it("settles every afternoon owed up to the period's end once, carry-over included", async () => {
    const position = await createPosition({ bonusEligible: false });
    const earlier = await appendPeriod("CLOSED", 31);
    const period = await appendPeriod("OPEN", 31);
    const carriedOver = await arrange({ date: workingDayIn(earlier), positionId: position, shift: "AFTERNOON" });
    const own = await arrange({ date: workingDayIn(period), positionId: position, shift: "AFTERNOON" });
    const later = await arrange({ date: addDays(period.endDate, 1), positionId: position, shift: "AFTERNOON" });

    const closed = await closeWith(period, [
      { assignment_id: own.id, amount: 5_000 },
      { assignment_id: carriedOver.id, amount: 1_000 },
    ]);
    expect(closed.error).toBeNull();

    const settled = unwrap(
      await service
        .from("afternoon_settlements")
        .select("assignment_id, employee_id, date, period_id, amount")
        .in("assignment_id", [own.id, carriedOver.id, later.id]),
    );
    expect(new Map(settled.map((row) => [row.assignment_id, row]))).toEqual(
      new Map([
        [own.id, { assignment_id: own.id, employee_id: own.employee_id, date: own.date, period_id: period.id, amount: 5_000 }],
        [
          carriedOver.id,
          { assignment_id: carriedOver.id, employee_id: carriedOver.employee_id, date: carriedOver.date, period_id: period.id, amount: 1_000 },
        ],
      ]),
    );
    expect(unwrap(await service.from("afternoon_owed_days").select("assignment_id").in("assignment_id", [own.id, carriedOver.id]))).toEqual([]);
    expect(await owedAfternoon(later.id)).toHaveLength(1);
  });

  it("refuses a plan that misses an owed afternoon, names none, or names one that is not owed", async () => {
    const position = await createPosition({ bonusEligible: false });
    const period = await appendPeriod("OPEN", 31);
    const owed = await arrange({ date: workingDayIn(period), positionId: position, shift: "AFTERNOON" });
    const morning = await arrange({ date: workingDayIn(period), positionId: position });
    const later = await arrange({ date: addDays(period.endDate, 1), positionId: position, shift: "AFTERNOON" });

    expect((await closeWith(period, undefined)).error?.code).toBe("CG001");
    expect((await closeWith(period, [])).error?.code).toBe("CG001");
    expect(
      (await closeWith(period, [{ assignment_id: owed.id, amount: 5_000 }, { assignment_id: morning.id, amount: 5_000 }])).error?.code,
    ).toBe("CG001");
    expect(
      (await closeWith(period, [{ assignment_id: owed.id, amount: 5_000 }, { assignment_id: later.id, amount: 5_000 }])).error?.code,
    ).toBe("CG001");

    expect(unwrap(await service.from("periods").select("status").eq("id", period.id).single()).status).toBe("OPEN");
    expect(unwrap(await service.from("afternoon_settlements").select("id").eq("assignment_id", owed.id))).toEqual([]);

    expect((await closeWith(period, [{ assignment_id: owed.id, amount: 5_000 }])).error).toBeNull();
  });

  it("still requires an afternoon on a paid position in the line's settlements, where it is stamped at 0", async () => {
    const period = await appendPeriod("OPEN", 31);
    const afternoon = await arrange({ date: workingDayIn(period), positionId: await createPosition(), shift: "AFTERNOON" });
    const plan = [{ assignment_id: afternoon.id, amount: 5_000 }];

    expect((await closeWith(period, plan, [afternoon.id])).error?.code).toBe("CG001");
    expect((await closeWith(period, plan)).error).toBeNull();

    const stamped = unwrap(await service.from("assignments").select("settled_in_period_id, settled_amount").eq("id", afternoon.id).single());
    expect(stamped).toEqual({ settled_in_period_id: period.id, settled_amount: 0 });
  });

  it("hides what was paid from the supervisor", async () => {
    expect(unwrap(await supervisor.from("afternoon_settlements").select("id"))).toEqual([]);
  });
});

describe("the review list and the shift", () => {
  it("lists a change of shift on a closed date that pays nothing in the morning", async () => {
    const earlier = await appendPeriod("CLOSED", 31);
    const day = await arrange({ date: workingDayIn(earlier), positionId: await createPosition({ bonusEligible: false }) });

    expect(unwrap(await service.from("review_items").select("history_id").eq("assignment_id", day.id))).toEqual([]);

    await service.from("assignments").update({ shift: "AFTERNOON" }).eq("id", day.id);

    const review = unwrap(
      await editor.from("review_history").select("period_id, previous_shift, new_shift").eq("assignment_id", day.id),
    );
    expect(review).toEqual([{ period_id: earlier.id, previous_shift: "MORNING", new_shift: "AFTERNOON" }]);
  });

  it("lists a new afternoon on a closed date, and its removal", async () => {
    const earlier = await appendPeriod("CLOSED", 31);
    const day = await arrange({ date: workingDayIn(earlier), positionId: await createPosition({ bonusEligible: false }), shift: "AFTERNOON" });
    await service.from("assignments").update({ deleted_at: new Date().toISOString() }).eq("id", day.id);

    const review = unwrap(await editor.from("review_history").select("previous_shift, new_shift").eq("assignment_id", day.id));
    expect(review).toEqual(
      expect.arrayContaining([
        { previous_shift: null, new_shift: "AFTERNOON" },
        { previous_shift: "AFTERNOON", new_shift: null },
      ]),
    );
    expect(review).toHaveLength(2);
  });
});
