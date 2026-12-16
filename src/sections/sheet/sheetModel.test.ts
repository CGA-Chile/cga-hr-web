import { describe, expect, it } from "vitest";
import type { BonusPosition, BonusSettingsVersion, DailyBonusResult } from "@/domain/bonus/types";
import type { DailyBonus } from "../bonus/dailyBonuses";
import type { Assignment, Employee } from "../day/queries";
import { buildPanelCells, buildSheet, cellPaint, copyFromPreviousDate, findPanelCell, toneOf, type CellBonus } from "./sheetModel";

const SETTINGS: BonusSettingsVersion = {
  effectiveFrom: "2026-01-01",
  effectiveTo: null,
  dailyCap: 1_000,
  maxAmountPerPerson: 300,
  positionRates: new Map(),
  dayRates: null,
  taskRates: new Map(),
  afternoonRate: null,
};

function employee(id: string, firstName: string, active = true): Employee {
  return { id, first_name: firstName, last_name: "Test", national_id: null, active };
}

function assignment(date: string, employeeId: string, positionId: string): Assignment {
  return {
    id: `${date}-${employeeId}`,
    date,
    employee_id: employeeId,
    position_id: positionId,
    note: null,
    settled_in_period_id: null,
    late: false,
    late_notified: null,
    left_early: false,
    bonus_task_id: null,
    shift: "MORNING",
  };
}

function bonus(date: string, result: DailyBonusResult): DailyBonus {
  return { date, settings: SETTINGS, dayRate: null, result };
}

const POSITIONS: BonusPosition[] = [
  { id: "RIE", bonusEligible: true, triggersEqualShare: false, absence: false },
  { id: "ACM", bonusEligible: true, triggersEqualShare: false, absence: false },
  { id: "BOD", bonusEligible: false, triggersEqualShare: false, absence: false },
];

const ana = employee("ana", "Ana");
const bruno = employee("bruno", "Bruno");
const gone = employee("gone", "Zoe", false);
const idle = employee("idle", "Yago", false);

describe("buildSheet", () => {
  const sheet = buildSheet({
    dates: ["2026-09-01", "2026-09-02", "2026-09-03"],
    employees: [bruno, idle, gone, ana],
    assignments: [
      assignment("2026-09-01", "ana", "RIE"),
      assignment("2026-09-01", "bruno", "RIE"),
      assignment("2026-09-02", "ana", "ACM"),
      assignment("2026-09-02", "gone", "BOD"),
    ],
    dailyBonuses: [
      bonus("2026-09-01", {
        scheme: "POSITION_RATE",
        perEmployee: [
          { employeeId: "ana", positionId: "RIE", amount: 400, late: false, leftEarly: false, bonusTaskId: null, shift: "MORNING" },
          { employeeId: "bruno", positionId: "RIE", amount: 400, late: false, leftEarly: false, bonusTaskId: null, shift: "MORNING" },
        ],
        total: 800,
        anomalies: [{ kind: "DUPLICATE_OCCUPANCY", positionId: "RIE", occupantCount: 2, affectsAmount: true }],
        taskBonuses: [],
        afternoonBonuses: [],
      }),
      bonus("2026-09-02", {
        scheme: "POSITION_RATE",
        perEmployee: [{ employeeId: "ana", positionId: "ACM", amount: 400, late: false, leftEarly: false, bonusTaskId: null, shift: "MORNING" }],
        total: 400,
        anomalies: [],
        taskBonuses: [],
        afternoonBonuses: [],
      }),
    ],
    positions: POSITIONS,
  });

  it("lists active people and inactive people with a day in the range, by name", () => {
    expect(sheet.rows.map((row) => row.employee.id)).toEqual(["ana", "bruno", "gone"]);
  });

  it("puts each assignment in its cell and marks the duplicated position", () => {
    const [anaRow] = sheet.rows;
    expect(anaRow.cells.map((cell) => cell.assignment?.position_id ?? null)).toEqual(["RIE", "ACM", null]);
    expect(anaRow.cells.map((cell) => cell.duplicated)).toEqual([true, false, false]);
  });

  it("adds up each person's bonus across the range, and the line's bonus per date", () => {
    expect(sheet.rows.map((row) => row.total)).toEqual([800, 400, 0]);
    expect(sheet.days.map((day) => day.total)).toEqual([800, 400, null]);
    expect(sheet.grandTotal).toBe(1_200);
  });

  it("flags the dates with an anomaly", () => {
    expect(sheet.days.map((day) => day.flagged)).toEqual([true, false, false]);
  });

  it("flags a date with assignments but no rates in force", () => {
    const noRates = buildSheet({
      dates: ["2026-09-01"],
      employees: [ana],
      assignments: [assignment("2026-09-01", "ana", "RIE")],
      dailyBonuses: [{ date: "2026-09-01", settings: null, dayRate: null, result: null }],
      positions: POSITIONS,
    });
    expect(noRates.days).toEqual([{ date: "2026-09-01", total: null, flagged: true }]);
  });

  it("without amounts, as the supervisor sees it, still marks and flags a duplicated position", () => {
    const withoutAmounts = buildSheet({
      dates: ["2026-09-01"],
      employees: [ana, bruno],
      assignments: [assignment("2026-09-01", "ana", "RIE"), assignment("2026-09-01", "bruno", "RIE")],
      dailyBonuses: [],
      positions: POSITIONS,
    });

    expect(withoutAmounts.rows.flatMap((row) => row.cells.map((cell) => cell.duplicated))).toEqual([true, true]);
    expect(withoutAmounts.days).toEqual([{ date: "2026-09-01", total: null, flagged: true }]);
    expect(withoutAmounts.rows.flatMap((row) => row.cells.map((cell) => cell.bonus))).toEqual([null, null]);
  });
});

describe("the breakdown under each row", () => {
  const sheet = buildSheet({
    dates: ["2026-09-04", "2026-09-05", "2026-09-07"],
    employees: [ana, bruno],
    assignments: [
      assignment("2026-09-04", "ana", "RIE"),
      assignment("2026-09-04", "bruno", "ACM"),
      assignment("2026-09-05", "ana", "BOD"),
      assignment("2026-09-07", "ana", "RIE"),
      assignment("2026-09-07", "bruno", "ACM"),
    ],
    dailyBonuses: [
      bonus("2026-09-04", {
        scheme: "EQUAL_SHARE",
        perEmployee: [
          { employeeId: "ana", positionId: "RIE", amount: 300, late: false, leftEarly: false, bonusTaskId: null, shift: "MORNING" },
          { employeeId: "bruno", positionId: "ACM", amount: 0, late: true, leftEarly: false, bonusTaskId: null, shift: "MORNING" },
        ],
        total: 300,
        anomalies: [],
        taskBonuses: [],
        afternoonBonuses: [],
      }),
      bonus("2026-09-05", {
        scheme: "DAY_RATE",
        perEmployee: [{ employeeId: "ana", positionId: "BOD", amount: 900, late: false, leftEarly: false, bonusTaskId: null, shift: "MORNING" }],
        total: 900,
        anomalies: [],
        taskBonuses: [],
        afternoonBonuses: [],
      }),
      bonus("2026-09-07", {
        scheme: "POSITION_RATE",
        perEmployee: [
          { employeeId: "ana", positionId: "RIE", amount: 200, late: false, leftEarly: false, bonusTaskId: null, shift: "MORNING" },
          { employeeId: "bruno", positionId: "ACM", amount: 150, late: false, leftEarly: false, bonusTaskId: null, shift: "MORNING" },
        ],
        total: 350,
        anomalies: [],
        taskBonuses: [],
        afternoonBonuses: [],
      }),
    ],
    positions: POSITIONS,
  });
  const [anaRow, brunoRow] = sheet.rows;

  it("splits each person's total into the carding line and the day rate, which add up to it", () => {
    expect(anaRow).toMatchObject({ carding: 500, dayRate: 900, total: 1_400 });
    expect(brunoRow).toMatchObject({ carding: 150, dayRate: 0, total: 150 });
  });

  it("gives each date the amount and the scheme that paid it", () => {
    expect(anaRow.cells.map((cell) => cell.bonus)).toEqual([
      { amount: 300, incomplete: false, basis: { scheme: "EQUAL_SHARE", sharedBy: 1 } },
      { amount: 900, incomplete: false, basis: { scheme: "DAY_RATE" } },
      { amount: 200, incomplete: false, basis: { scheme: "POSITION_RATE" } },
    ]);
  });

  it("keeps a day lost to arriving late as an incomplete zero, left out of those sharing", () => {
    expect(brunoRow.cells.map((cell) => cell.bonus)).toEqual([
      { amount: 0, incomplete: true, basis: { scheme: "EQUAL_SHARE", sharedBy: 1 } },
      null,
      { amount: 150, incomplete: false, basis: { scheme: "POSITION_RATE" } },
    ]);
  });
  it("shows a bonus task as the cell's only bonus, in its own breakdown, inside the person's total", () => {
    const onTask = buildSheet({
      dates: ["2026-09-07"],
      employees: [ana],
      assignments: [assignment("2026-09-07", "ana", "RIE")],
      dailyBonuses: [
        bonus("2026-09-07", {
          scheme: "POSITION_RATE",
          perEmployee: [{ employeeId: "ana", positionId: "RIE", amount: 0, late: false, leftEarly: false, bonusTaskId: "truck", shift: "MORNING" }],
          total: 0,
          anomalies: [],
          taskBonuses: [{ employeeId: "ana", positionId: "RIE", bonusTaskId: "truck", amount: 3_000 }],
          afternoonBonuses: [],
        }),
      ],
      positions: POSITIONS,
    });

    expect(onTask.rows[0].cells[0].bonus).toEqual({ amount: 3_000, incomplete: false, basis: { scheme: "TASK", bonusTaskId: "truck" } });
    expect(onTask.rows[0]).toMatchObject({ carding: 0, tasks: 3_000, total: 3_000 });
    expect(onTask.grandTotal).toBe(3_000);
  });

  it("shows an afternoon as the cell's only bonus, in its own breakdown, inside the person's and the date's totals", () => {
    const inAfternoon = buildSheet({
      dates: ["2026-09-07"],
      employees: [ana, bruno],
      assignments: [{ ...assignment("2026-09-07", "ana", "RIE"), shift: "AFTERNOON" }, assignment("2026-09-07", "bruno", "RIE")],
      dailyBonuses: [
        bonus("2026-09-07", {
          scheme: "EQUAL_SHARE",
          perEmployee: [
            { employeeId: "ana", positionId: "RIE", amount: 0, late: false, leftEarly: false, bonusTaskId: null, shift: "AFTERNOON" },
            { employeeId: "bruno", positionId: "RIE", amount: 300, late: false, leftEarly: false, bonusTaskId: null, shift: "MORNING" },
          ],
          total: 300,
          anomalies: [],
          taskBonuses: [],
          afternoonBonuses: [{ employeeId: "ana", positionId: "RIE", amount: 5_000 }],
        }),
      ],
      positions: POSITIONS,
    });
    const [anaRow, brunoRow] = inAfternoon.rows;

    expect(anaRow.cells[0].bonus).toEqual({ amount: 5_000, incomplete: false, basis: { scheme: "AFTERNOON" } });
    expect(anaRow).toMatchObject({ carding: 0, afternoon: 5_000, total: 5_000 });
    expect(brunoRow.cells[0].bonus).toEqual({ amount: 300, incomplete: false, basis: { scheme: "EQUAL_SHARE", sharedBy: 1 } });
    expect(inAfternoon.rows.map((row) => row.cells[0].duplicated)).toEqual([false, false]);
    expect(inAfternoon.days[0].total).toBe(5_300);
  });

  it("counts a date whose only bonus is an afternoon", () => {
    const onlyAfternoon = buildSheet({
      dates: ["2026-09-07"],
      employees: [ana],
      assignments: [{ ...assignment("2026-09-07", "ana", "BOD"), shift: "AFTERNOON" }],
      dailyBonuses: [
        bonus("2026-09-07", {
          scheme: "POSITION_RATE",
          perEmployee: [],
          total: 0,
          anomalies: [],
          taskBonuses: [],
          afternoonBonuses: [{ employeeId: "ana", positionId: "BOD", amount: 5_000 }],
        }),
      ],
      positions: POSITIONS,
    });

    expect(onlyAfternoon.days[0].total).toBe(5_000);
    expect(onlyAfternoon.grandTotal).toBe(5_000);
  });
});

it("colours a cell by what its position is, never by its code", () => {
  expect(toneOf({ type: "WORK", bonus_eligible: true, triggers_equal_share: false })).toBe("LINE");
  expect(toneOf({ type: "WORK", bonus_eligible: true, triggers_equal_share: true })).toBe("TRIGGER");
  expect(toneOf({ type: "WORK", bonus_eligible: false, triggers_equal_share: false })).toBe("OTHER");
  expect(toneOf({ type: "ABSENCE", bonus_eligible: false, triggers_equal_share: false })).toBe("ABSENCE");
});

describe("cellPaint", () => {
  const taskColors = new Map([["violet", "#6d4fc2"], ["pale", "#d6c8f5"], ["plain", null]]);
  const colors = { task: (id: string) => taskColors.get(id) ?? null, afternoon: "#f2b705" };
  const onTask = (bonusTaskId: string | null) => ({ ...assignment("2026-09-01", "ana", "ACM"), bonus_task_id: bonusTaskId });
  const inAfternoon = (bonusTaskId: string | null = null) => ({ ...onTask(bonusTaskId), shift: "AFTERNOON" as const });

  it("paints a task holder's cell in the task's colour, with text that reads on it", () => {
    expect(cellPaint({ assignment: onTask("violet"), duplicated: false }, colors)).toEqual({ background: "#6d4fc2", text: "#ffffff" });
    expect(cellPaint({ assignment: onTask("pale"), duplicated: false }, colors)).toEqual({ background: "#d6c8f5", text: "#000000" });
  });

  it("paints an afternoon cell in the afternoon's colour, with text that reads on it", () => {
    expect(cellPaint({ assignment: inAfternoon(), duplicated: false }, colors)).toEqual({ background: "#f2b705", text: "#000000" });
  });

  it("puts a task's colour over the afternoon's, and the afternoon's over a task with no colour", () => {
    expect(cellPaint({ assignment: inAfternoon("violet"), duplicated: false }, colors)?.background).toBe("#6d4fc2");
    expect(cellPaint({ assignment: inAfternoon("plain"), duplicated: false }, colors)?.background).toBe("#f2b705");
  });

  it("keeps the position's tone on a morning without a task, or with a task with no colour", () => {
    expect(cellPaint({ assignment: onTask(null), duplicated: false }, colors)).toBeNull();
    expect(cellPaint({ assignment: onTask("plain"), duplicated: false }, colors)).toBeNull();
    expect(cellPaint({ assignment: null, duplicated: false }, colors)).toBeNull();
  });

  it("lets the duplicate's paint win", () => {
    expect(cellPaint({ assignment: onTask("violet"), duplicated: true }, colors)).toBeNull();
    expect(cellPaint({ assignment: inAfternoon(), duplicated: true }, colors)).toBeNull();
  });

  it("paints the second person on a position who holds a task, and marks no duplicate", () => {
    const sheet = buildSheet({
      dates: ["2026-09-01"],
      employees: [ana, bruno],
      assignments: [onTask("violet"), assignment("2026-09-01", "bruno", "ACM")],
      dailyBonuses: [],
      positions: POSITIONS,
    });
    const [anaCell, brunoCell] = sheet.rows.map((row) => row.cells[0]);
    expect([anaCell.duplicated, brunoCell.duplicated]).toEqual([false, false]);
    expect(cellPaint(anaCell, colors)?.background).toBe("#6d4fc2");
    expect(cellPaint(brunoCell, colors)).toBeNull();
  });
});

describe("copyFromPreviousDate", () => {
  const rows = [ana, bruno, gone].map((employee) => ({ employee }));

  it("fills only the empty cells", () => {
    const assignments = [
      assignment("2026-09-01", "ana", "RIE"),
      assignment("2026-09-01", "bruno", "ACM"),
      assignment("2026-09-02", "bruno", "LIC"),
    ];

    expect(copyFromPreviousDate("2026-09-02", rows, assignments)).toEqual({
      from: "2026-09-01",
      cells: [{ employeeId: "ana", positionId: "RIE", shift: "MORNING" }],
    });
  });

  it("copies each cell's shift with its position", () => {
    const assignments = [{ ...assignment("2026-09-01", "ana", "RIE"), shift: "AFTERNOON" as const }];

    expect(copyFromPreviousDate("2026-09-02", rows, assignments)?.cells).toEqual([
      { employeeId: "ana", positionId: "RIE", shift: "AFTERNOON" },
    ]);
  });

  it("skips back over empty dates, so Monday copies Saturday", () => {
    const assignments = [assignment("2026-09-12", "ana", "RIE"), assignment("2026-09-15", "bruno", "ACM")];

    expect(copyFromPreviousDate("2026-09-14", rows, assignments)?.from).toBe("2026-09-12");
  });

  it("has nothing to copy when no earlier date has anything", () => {
    expect(copyFromPreviousDate("2026-09-01", rows, [assignment("2026-09-02", "ana", "RIE")])).toBeNull();
  });
});

describe("panel cells", () => {
  const late = { ...assignment("2026-09-01", "ana", "RIE"), note: "Llegó 9:15", late: true, late_notified: true };
  const lateBonus: CellBonus = { amount: 0, incomplete: true, basis: { scheme: "POSITION_RATE" } };
  const rows = [
    {
      employee: ana,
      cells: [
        { date: "2026-09-01", assignment: late, duplicated: false, bonus: lateBonus, mismatch: null },
        { date: "2026-09-02", assignment: null, duplicated: false, bonus: null, mismatch: null },
        { date: "2026-09-03", assignment: null, duplicated: false, bonus: null, mismatch: "CLOCKED_WITHOUT_POSITION" as const },
      ],
    },
  ];

  it("hands the panel what the cell holds: position, note, marks, task and shift", () => {
    const cells = buildPanelCells(rows, true);
    expect(findPanelCell(cells, { date: "2026-09-01", employeeId: "ana" }).assignment).toEqual({
      position_id: "RIE",
      note: "Llegó 9:15",
      late: true,
      late_notified: true,
      left_early: false,
      bonus_task_id: null,
      shift: "MORNING",
    });
  });

  it("gives the bonus to a role that sees amounts, and null to an empty cell", () => {
    const cells = buildPanelCells(rows, true);
    expect(findPanelCell(cells, { date: "2026-09-01", employeeId: "ana" }).bonus).toEqual(lateBonus);
    expect(findPanelCell(cells, { date: "2026-09-02", employeeId: "ana" })).toEqual({
      assignment: null,
      bonus: null,
      mismatch: null,
    });
  });

  it("leaves the bonus out entirely for a role that never sees one", () => {
    const cells = buildPanelCells(rows, false);
    expect(findPanelCell(cells, { date: "2026-09-01", employeeId: "ana" }).bonus).toBeUndefined();
    expect(findPanelCell(cells, { date: "2026-09-02", employeeId: "ana" }).bonus).toBeUndefined();
    expect(JSON.stringify(cells)).not.toContain('"amount"');
  });

  it("hands the panel a mismatch on an empty cell too", () => {
    const cells = buildPanelCells(rows, true);
    expect(findPanelCell(cells, { date: "2026-09-03", employeeId: "ana" })).toEqual({
      assignment: null,
      bonus: null,
      mismatch: "CLOCKED_WITHOUT_POSITION",
    });
  });
});

describe("buildSheet with Workera", () => {
  it("puts each cell's mismatch on it, empty cells included", () => {
    const sheet = buildSheet({
      dates: ["2026-09-01", "2026-09-02"],
      employees: [ana],
      assignments: [assignment("2026-09-01", "ana", "RIE")],
      dailyBonuses: [],
      positions: POSITIONS,
      mismatchOf: (date, _employee, held) =>
        held ? "POSITION_WITHOUT_CLOCKING" : date === "2026-09-02" ? "CLOCKED_WITHOUT_POSITION" : null,
    });

    expect(sheet.rows[0].cells.map((cell) => cell.mismatch)).toEqual([
      "POSITION_WITHOUT_CLOCKING",
      "CLOCKED_WITHOUT_POSITION",
    ]);
  });

  it("shows no mismatch where Workera is not read", () => {
    const sheet = buildSheet({ dates: ["2026-09-01"], employees: [ana], assignments: [], dailyBonuses: [], positions: POSITIONS });

    expect(sheet.rows[0].cells[0].mismatch).toBeNull();
  });
});
