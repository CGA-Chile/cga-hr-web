import { describe, expect, it } from "vitest";
import { calculateDailyBonus } from "./calculateDailyBonus";
import type { BonusAssignment, BonusPosition, BonusSettings } from "./types";

// Example values from docs/DOMAIN.md §5. Fictional by design: they keep the structure of the
// real rates (three equal rates, a lower fourth, the four summing exactly to the cap) and
// nothing else.
const RIETER: BonusPosition = { id: "rieter", bonusEligible: true, triggersEqualShare: false, absence: false };
const ACM: BonusPosition = { id: "acm", bonusEligible: true, triggersEqualShare: false, absence: false };
const ENCAJADOR_ACM: BonusPosition = {
  id: "encajador-acm",
  bonusEligible: true,
  triggersEqualShare: false,
  absence: false,
};
const ALIMENTADOR_RIETER: BonusPosition = {
  id: "alimentador-rieter",
  bonusEligible: true,
  triggersEqualShare: false,
  absence: false,
};
const PACKING_ACM: BonusPosition = {
  id: "packing-acm",
  bonusEligible: true,
  triggersEqualShare: true,
  absence: false,
};
const BODEGA: BonusPosition = { id: "bodega", bonusEligible: false, triggersEqualShare: false, absence: false };
const LICENCIA: BonusPosition = { id: "licencia", bonusEligible: false, triggersEqualShare: false, absence: true };

const POSITIONS = [RIETER, ACM, ENCAJADOR_ACM, ALIMENTADOR_RIETER, PACKING_ACM, BODEGA, LICENCIA];

const SETTINGS: BonusSettings = {
  dailyCap: 15_000,
  maxAmountPerPerson: 2_500,
  dayRates: null,
  taskRates: new Map([["unloading", 3_000]]),
  afternoonRate: 5_000,
  positionRates: new Map([
    [RIETER.id, 4_000],
    [ACM.id, 4_000],
    [ENCAJADOR_ACM.id, 4_000],
    [ALIMENTADOR_RIETER.id, 3_000],
  ]),
};

let nextEmployee = 0;
function assign(position: BonusPosition): BonusAssignment {
  nextEmployee += 1;
  return { employeeId: `employee-${nextEmployee}`, positionId: position.id, late: false, leftEarly: false, bonusTaskId: null, shift: "MORNING" };
}

function calculate(assignments: BonusAssignment[], settings: BonusSettings = SETTINGS) {
  return calculateDailyBonus({ assignments, positions: POSITIONS, settings, dayRate: null });
}

function amounts(result: ReturnType<typeof calculate>) {
  return result.perEmployee.map((entry) => entry.amount);
}

describe("POSITION_RATE: each filled position earns its own rate", () => {
  it("case 1 — all four rate-bearing positions filled pay their rates and total the cap", () => {
    const result = calculate([
      assign(RIETER),
      assign(ACM),
      assign(ENCAJADOR_ACM),
      assign(ALIMENTADOR_RIETER),
    ]);

    expect(result.scheme).toBe("POSITION_RATE");
    expect(amounts(result)).toEqual([4_000, 4_000, 4_000, 3_000]);
    expect(result.total).toBe(15_000);
    expect(result.anomalies).toEqual([]);
  });

  it("case 2 — an empty position lowers the total and its rate is not redistributed", () => {
    const result = calculate([assign(RIETER), assign(ENCAJADOR_ACM), assign(ALIMENTADOR_RIETER)]);

    expect(result.scheme).toBe("POSITION_RATE");
    expect(amounts(result)).toEqual([4_000, 4_000, 3_000]);
    expect(result.total).toBe(11_000);
    expect(result.anomalies).toEqual([]);
  });

  it("case 3 — a lone Rieter operator earns only the Rieter rate", () => {
    const result = calculate([assign(RIETER)]);

    expect(amounts(result)).toEqual([4_000]);
    expect(result.total).toBe(4_000);
    expect(result.anomalies).toEqual([]);
  });
});

describe("the daily cap constrains what is settled, not what is calculated", () => {
  it("case 13 — a duplicated rate-bearing position pays both occupants, unclamped and marked", () => {
    const result = calculate([
      assign(RIETER),
      assign(RIETER),
      assign(ACM),
      assign(ENCAJADOR_ACM),
      assign(ALIMENTADOR_RIETER),
    ]);

    expect(result.scheme).toBe("POSITION_RATE");
    expect(amounts(result)).toEqual([4_000, 4_000, 4_000, 4_000, 3_000]);
    expect(result.total).toBe(19_000);
    expect(result.anomalies).toEqual([
      { kind: "DUPLICATE_OCCUPANCY", positionId: RIETER.id, occupantCount: 2, affectsAmount: true },
      { kind: "ABOVE_DAILY_CAP", total: 19_000, dailyCap: 15_000 },
    ]);
  });

  it("case 14 — under equal share a duplicate only raises n: no cap mark, but still the quiet duplicate mark", () => {
    const result = calculate([
      assign(RIETER),
      assign(RIETER),
      assign(ACM),
      assign(ENCAJADOR_ACM),
      assign(ALIMENTADOR_RIETER),
      assign(PACKING_ACM),
    ]);

    expect(result.scheme).toBe("EQUAL_SHARE");
    expect(amounts(result)).toEqual(Array(6).fill(2_500));
    expect(result.total).toBe(15_000);
    expect(result.anomalies).toEqual([
      { kind: "DUPLICATE_OCCUPANCY", positionId: RIETER.id, occupantCount: 2, affectsAmount: false },
    ]);
  });
});

describe("EQUAL_SHARE: a scheme trigger on the date makes everyone on the line earn the same", () => {
  const FULL_LINE = [RIETER, ACM, ENCAJADOR_ACM, ALIMENTADOR_RIETER];

  it("case 4 — four line positions plus two inline packers share the cap at the per-person maximum", () => {
    const result = calculate([...FULL_LINE.map(assign), assign(PACKING_ACM), assign(PACKING_ACM)]);

    expect(result.scheme).toBe("EQUAL_SHARE");
    expect(amounts(result)).toEqual([2_500, 2_500, 2_500, 2_500, 2_500, 2_500]);
    expect(result.total).toBe(15_000);
    expect(result.anomalies).toEqual([]);
  });

  it("case 5 — a small crew is held to the per-person maximum, leaving the cap unspent", () => {
    const result = calculate([...FULL_LINE.map(assign), assign(PACKING_ACM)]);

    expect(result.scheme).toBe("EQUAL_SHARE");
    expect(amounts(result)).toEqual([2_500, 2_500, 2_500, 2_500, 2_500]);
    expect(result.total).toBe(12_500);
    expect(result.anomalies).toEqual([]);
  });

  it("case 6 — the share truncates down to the peso, so the total lands just under the cap", () => {
    const result = calculate([...FULL_LINE.map(assign), ...[1, 2, 3].map(() => assign(PACKING_ACM))]);

    expect(amounts(result)).toEqual(Array(7).fill(2_142));
    expect(result.total).toBe(14_994);
    expect(result.anomalies).toEqual([]);
  });

  it("case 7 — a large crew splits the cap evenly", () => {
    const packers = Array.from({ length: 26 }, () => assign(PACKING_ACM));
    const result = calculate([...FULL_LINE.map(assign), ...packers]);

    expect(amounts(result)).toEqual(Array(30).fill(500));
    expect(result.total).toBe(15_000);
    expect(result.anomalies).toEqual([]);
  });

  it("case 8 — an empty line position under equal share just lowers n", () => {
    const result = calculate([
      assign(RIETER),
      assign(ACM),
      assign(ENCAJADOR_ACM),
      assign(PACKING_ACM),
    ]);

    expect(amounts(result)).toEqual([2_500, 2_500, 2_500, 2_500]);
    expect(result.total).toBe(10_000);
    expect(result.anomalies).toEqual([]);
  });
});

describe("the scheme trigger is data, not a position code", () => {
  it("any position flagged as trigger switches the scheme, whatever its id", () => {
    const secondInlinePacking: BonusPosition = {
      id: "some-future-position",
      bonusEligible: true,
      triggersEqualShare: true,
      absence: false,
    };
    const result = calculateDailyBonus({
      assignments: [assign(RIETER), assign(secondInlinePacking)],
      positions: [...POSITIONS, secondInlinePacking],
      settings: SETTINGS,
      dayRate: null,
    });

    expect(result.scheme).toBe("EQUAL_SHARE");
    expect(amounts(result)).toEqual([2_500, 2_500]);
  });

  it("a scheme trigger with several occupants is never marked as a duplicate", () => {
    const result = calculate([assign(RIETER), assign(PACKING_ACM), assign(PACKING_ACM)]);

    expect(result.anomalies).toEqual([]);
  });

  it("the scheme trigger needs no rate, because it is never evaluated under POSITION_RATE", () => {
    expect(SETTINGS.positionRates.has(PACKING_ACM.id)).toBe(false);
    expect(() => calculate([assign(RIETER), assign(PACKING_ACM)])).not.toThrow();
  });

  it("a rate-bearing position with no rate in force is refused rather than paid zero", () => {
    const withoutAcmRate: BonusSettings = {
      ...SETTINGS,
      positionRates: new Map([[RIETER.id, 4_000]]),
    };

    expect(() => calculate([assign(RIETER), assign(ACM)], withoutAcmRate)).toThrow(/acm/);
  });
});

describe("only bonus-eligible positions earn", () => {
  it("case 9 — a date with no bonus-eligible assignment pays nobody", () => {
    const result = calculate([assign(BODEGA), assign(BODEGA), assign(LICENCIA)]);

    expect(result.perEmployee).toEqual([]);
    expect(result.total).toBe(0);
    expect(result.anomalies).toEqual([]);
  });

  it("case 10 — someone on an absence position earns nothing and does not count toward n", () => {
    const absent = assign(LICENCIA);
    const result = calculate([
      assign(RIETER),
      assign(ACM),
      assign(ENCAJADOR_ACM),
      assign(ALIMENTADOR_RIETER),
      assign(PACKING_ACM),
      assign(PACKING_ACM),
      assign(PACKING_ACM),
      absent,
    ]);

    expect(result.perEmployee.map((entry) => entry.employeeId)).not.toContain(absent.employeeId);
    expect(amounts(result)).toEqual(Array(7).fill(2_142));
    expect(result.total).toBe(14_994);
  });
});

describe("DAY_RATE: on a Saturday, Sunday or holiday everyone who worked earns the day rate", () => {
  const DAY_RATE = 10_000;

  function onDayRate(assignments: BonusAssignment[], settings: BonusSettings = SETTINGS) {
    return calculateDailyBonus({ assignments, positions: POSITIONS, settings, dayRate: DAY_RATE });
  }

  it("pays the line and every other work position the same amount, whatever the position", () => {
    const result = onDayRate([assign(RIETER), assign(ACM), assign(BODEGA)]);

    expect(result.scheme).toBe("DAY_RATE");
    expect(amounts(result)).toEqual([DAY_RATE, DAY_RATE, DAY_RATE]);
    expect(result.total).toBe(30_000);
  });

  it("pays nobody on an absence position", () => {
    const absent = assign(LICENCIA);
    const result = onDayRate([assign(BODEGA), absent]);

    expect(result.perEmployee.map((entry) => entry.employeeId)).not.toContain(absent.employeeId);
    expect(result.total).toBe(DAY_RATE);
  });

  it("takes precedence over a scheme trigger: inline packing earns the day rate too, not a share", () => {
    const result = onDayRate([assign(RIETER), assign(PACKING_ACM)]);

    expect(result.scheme).toBe("DAY_RATE");
    expect(amounts(result)).toEqual([DAY_RATE, DAY_RATE]);
  });

  it("is not held to the daily cap, so a large crew is not marked above it", () => {
    const crew = Array.from({ length: 6 }, () => assign(BODEGA));
    const result = onDayRate(crew);

    expect(result.total).toBe(60_000);
    expect(result.anomalies).toEqual([]);
  });

  it("needs no position rate, so a version without one for a filled position still pays", () => {
    const noRates: BonusSettings = { ...SETTINGS, positionRates: new Map() };

    expect(onDayRate([assign(RIETER)], noRates).total).toBe(DAY_RATE);
  });

  it("still marks a duplicated rate-bearing position, quietly, since it does not change the amount", () => {
    const result = onDayRate([assign(RIETER), assign(RIETER)]);

    expect(result.anomalies).toEqual([
      { kind: "DUPLICATE_OCCUPANCY", positionId: RIETER.id, occupantCount: 2, affectsAmount: false },
    ]);
  });
});

describe("a late arrival is on the sheet but not on the line", () => {
  const late = (position: BonusPosition): BonusAssignment => ({ ...assign(position), late: true });

  it("under POSITION_RATE earns nothing, and the position's rate is not passed to anyone", () => {
    const result = calculate([late(RIETER), assign(ACM)]);

    expect(amounts(result)).toEqual([0, 4_000]);
    expect(result.total).toBe(4_000);
  });

  it("under EQUAL_SHARE earns nothing and does not count toward n", () => {
    const result = calculate([
      late(RIETER),
      assign(ACM),
      assign(ENCAJADOR_ACM),
      assign(ALIMENTADOR_RIETER),
      assign(PACKING_ACM),
      assign(PACKING_ACM),
      assign(PACKING_ACM),
    ]);

    expect(amounts(result)).toEqual([0, 2_500, 2_500, 2_500, 2_500, 2_500, 2_500]);
    expect(result.total).toBe(15_000);
  });

  it("is still listed, marked late, so the close settles them at zero", () => {
    const person = late(RIETER);

    expect(calculate([person]).perEmployee).toEqual([
      { employeeId: person.employeeId, positionId: RIETER.id, amount: 0, late: true, leftEarly: false, bonusTaskId: null, shift: "MORNING" },
    ]);
  });

  it("does not count as an occupant: whoever covered the position is paid without a duplicate mark", () => {
    const result = calculate([late(RIETER), assign(RIETER)]);

    expect(amounts(result)).toEqual([0, 4_000]);
    expect(result.anomalies).toEqual([]);
  });

  it("on a day-rate date earns nothing either", () => {
    const result = calculateDailyBonus({
      assignments: [late(BODEGA), assign(BODEGA)],
      positions: POSITIONS,
      settings: SETTINGS,
      dayRate: 10_000,
    });

    expect(amounts(result)).toEqual([0, 10_000]);
  });

  it("alone on the line does not make a scheme trigger count", () => {
    const result = calculate([assign(RIETER), late(PACKING_ACM)]);

    expect(result.scheme).toBe("POSITION_RATE");
    expect(amounts(result)).toEqual([4_000, 0]);
  });
});

describe("leaving early is an incomplete day, paid like a late arrival", () => {
  const leftEarly = (position: BonusPosition): BonusAssignment => ({ ...assign(position), leftEarly: true });

  it("case 22 — under POSITION_RATE earns nothing, and the position's rate is not passed to anyone", () => {
    const result = calculate([leftEarly(RIETER), assign(ACM)]);

    expect(amounts(result)).toEqual([0, 4_000]);
    expect(result.total).toBe(4_000);
  });

  it("case 23 — under EQUAL_SHARE earns nothing and does not count toward n", () => {
    const result = calculate([
      leftEarly(RIETER),
      assign(ACM),
      assign(ENCAJADOR_ACM),
      assign(ALIMENTADOR_RIETER),
      assign(PACKING_ACM),
      assign(PACKING_ACM),
      assign(PACKING_ACM),
    ]);

    expect(amounts(result)).toEqual([0, 2_500, 2_500, 2_500, 2_500, 2_500, 2_500]);
  });

  it("case 24 — does not count as an occupant: whoever covered the position is paid without a duplicate mark", () => {
    const result = calculate([leftEarly(RIETER), assign(RIETER)]);

    expect(amounts(result)).toEqual([0, 4_000]);
    expect(result.anomalies).toEqual([]);
  });

  it("case 25 — on a day-rate date earns nothing either", () => {
    const result = calculateDailyBonus({
      assignments: [leftEarly(BODEGA), assign(BODEGA)],
      positions: POSITIONS,
      settings: SETTINGS,
      dayRate: 10_000,
    });

    expect(amounts(result)).toEqual([0, 10_000]);
  });

  it("is listed with its mark, so the summary can say why the amount is zero", () => {
    const person = { ...leftEarly(RIETER), late: true };

    expect(calculate([person]).perEmployee).toEqual([
      { employeeId: person.employeeId, positionId: RIETER.id, amount: 0, late: true, leftEarly: true, bonusTaskId: null, shift: "MORNING" },
    ]);
  });
});

describe("a bonus task is the person's only bonus that day", () => {
  const UNLOADING = "unloading";
  const onTask = (position: BonusPosition): BonusAssignment => ({ ...assign(position), bonusTaskId: UNLOADING });

  it("case 26 — under POSITION_RATE the line pays them nothing, the rate is not passed on, and the task pays its amount", () => {
    const person = onTask(RIETER);
    const result = calculate([person, assign(ACM)]);

    expect(amounts(result)).toEqual([0, 4_000]);
    expect(result.total).toBe(4_000);
    expect(result.taskBonuses).toEqual([
      { employeeId: person.employeeId, positionId: RIETER.id, bonusTaskId: UNLOADING, amount: 3_000 },
    ]);
  });

  it("case 27 — under EQUAL_SHARE they do not count toward n", () => {
    const result = calculate([
      onTask(RIETER),
      assign(ACM),
      assign(ENCAJADOR_ACM),
      assign(ALIMENTADOR_RIETER),
      assign(PACKING_ACM),
      assign(PACKING_ACM),
      assign(PACKING_ACM),
    ]);

    expect(amounts(result)).toEqual([0, 2_500, 2_500, 2_500, 2_500, 2_500, 2_500]);
    expect(result.taskBonuses.map((task) => task.amount)).toEqual([3_000]);
  });

  it("case 28 — they are not an occupant: whoever covered the position is paid without a duplicate mark", () => {
    const result = calculate([onTask(RIETER), assign(RIETER)]);

    expect(amounts(result)).toEqual([0, 4_000]);
    expect(result.anomalies).toEqual([]);
  });

  it("case 29 — on a day-rate date they earn the task, not the day rate", () => {
    const result = calculateDailyBonus({
      assignments: [onTask(BODEGA), assign(BODEGA)],
      positions: POSITIONS,
      settings: SETTINGS,
      dayRate: 10_000,
    });

    expect(amounts(result)).toEqual([0, 10_000]);
    expect(result.total).toBe(10_000);
    expect(result.taskBonuses.map((task) => task.amount)).toEqual([3_000]);
  });

  it("case 30 — arriving late or leaving early does not take the task away", () => {
    const person = { ...onTask(RIETER), late: true, leftEarly: true };

    expect(calculate([person]).taskBonuses.map((task) => task.amount)).toEqual([3_000]);
  });

  it("case 31 — pays off the line too, outside the line's total and the daily cap", () => {
    const result = calculate([
      assign(RIETER),
      assign(ACM),
      assign(ENCAJADOR_ACM),
      assign(ALIMENTADOR_RIETER),
      onTask(BODEGA),
    ]);

    expect(result.total).toBe(15_000);
    expect(result.anomalies).toEqual([]);
    expect(result.taskBonuses.map((task) => task.amount)).toEqual([3_000]);
  });

  it("is listed on the line with its task, so the close settles the line at zero and the summary says why", () => {
    const person = onTask(RIETER);

    expect(calculate([person]).perEmployee).toEqual([
      { employeeId: person.employeeId, positionId: RIETER.id, amount: 0, late: false, leftEarly: false, bonusTaskId: UNLOADING, shift: "MORNING" },
    ]);
  });

  it("pays nothing on an absence", () => {
    expect(calculate([onTask(LICENCIA)]).taskBonuses).toEqual([]);
  });

  it("refuses a task with no amount in force rather than paying it zero", () => {
    const noTaskRates: BonusSettings = { ...SETTINGS, taskRates: new Map() };

    expect(() => calculate([onTask(BODEGA)], noTaskRates)).toThrow(/No rate in force for bonus task/);
  });
});

describe("an afternoon is off the carding line and earns only the afternoon rate", () => {
  const inAfternoon = (position: BonusPosition): BonusAssignment => ({ ...assign(position), shift: "AFTERNOON" });
  const FULL_LINE = [RIETER, ACM, ENCAJADOR_ACM, ALIMENTADOR_RIETER];

  it("case 34: the morning line pays its rates, the afternoon on ACM is no duplicate and is paid apart", () => {
    const person = inAfternoon(ACM);
    const result = calculate([...FULL_LINE.map(assign), person]);

    expect(result.scheme).toBe("POSITION_RATE");
    expect(amounts(result)).toEqual([4_000, 4_000, 4_000, 3_000, 0]);
    expect(result.total).toBe(15_000);
    expect(result.anomalies).toEqual([]);
    expect(result.afternoonBonuses).toEqual([{ employeeId: person.employeeId, positionId: ACM.id, amount: 5_000 }]);
  });

  it("case 35: an afternoon on a scheme trigger does not switch the line to equal share", () => {
    const result = calculate([...FULL_LINE.map(assign), inAfternoon(PACKING_ACM)]);

    expect(result.scheme).toBe("POSITION_RATE");
    expect(amounts(result)).toEqual([4_000, 4_000, 4_000, 3_000, 0]);
    expect(result.afternoonBonuses.map((bonus) => bonus.amount)).toEqual([5_000]);
  });

  it("case 36: under equal share the afternoon does not count toward n", () => {
    const result = calculate([...FULL_LINE.map(assign), assign(PACKING_ACM), inAfternoon(ACM)]);

    expect(result.scheme).toBe("EQUAL_SHARE");
    expect(amounts(result)).toEqual([2_500, 2_500, 2_500, 2_500, 2_500, 0]);
    expect(result.total).toBe(12_500);
    expect(result.afternoonBonuses.map((bonus) => bonus.amount)).toEqual([5_000]);
  });

  it("case 37: pays any work position, off the line too", () => {
    const result = calculate([inAfternoon(BODEGA)]);

    expect(result.total).toBe(0);
    expect(result.afternoonBonuses.map((bonus) => bonus.amount)).toEqual([5_000]);
  });

  it("case 38: arriving late or leaving early does not take the afternoon away", () => {
    const person = { ...inAfternoon(RIETER), late: true, leftEarly: true };

    expect(calculate([person]).afternoonBonuses.map((bonus) => bonus.amount)).toEqual([5_000]);
  });

  it("case 39: a bonus task wins, so the afternoon pays nothing", () => {
    const result = calculate([{ ...inAfternoon(RIETER), bonusTaskId: "unloading" }]);

    expect(result.taskBonuses.map((task) => task.amount)).toEqual([3_000]);
    expect(result.afternoonBonuses).toEqual([]);
  });

  it("case 40: on a day-rate date pays the afternoon rate, not the day rate", () => {
    const person = inAfternoon(BODEGA);
    const result = calculateDailyBonus({
      assignments: [person, assign(BODEGA)],
      positions: POSITIONS,
      settings: SETTINGS,
      dayRate: 10_000,
    });

    expect(result.scheme).toBe("DAY_RATE");
    expect(amounts(result)).toEqual([0, 10_000]);
    expect(result.total).toBe(10_000);
    expect(result.afternoonBonuses.map((bonus) => bonus.amount)).toEqual([5_000]);
  });

  it("case 41: two people on one position in the afternoon are each paid, without a duplicate mark", () => {
    const result = calculate([inAfternoon(ACM), inAfternoon(ACM)]);

    expect(result.afternoonBonuses.map((bonus) => bonus.amount)).toEqual([5_000, 5_000]);
    expect(result.anomalies).toEqual([]);
  });

  it("case 42: refuses an afternoon under a version with no afternoon rate rather than paying it zero", () => {
    const noAfternoonRate: BonusSettings = { ...SETTINGS, afternoonRate: null };

    expect(() => calculate([inAfternoon(BODEGA)], noAfternoonRate)).toThrow(/No afternoon rate in force/);
  });

  it("is listed on the line at zero with its shift, so the close settles the line and the summary says why", () => {
    const person = inAfternoon(RIETER);

    expect(calculate([person]).perEmployee).toEqual([
      { employeeId: person.employeeId, positionId: RIETER.id, amount: 0, late: false, leftEarly: false, bonusTaskId: null, shift: "AFTERNOON" },
    ]);
  });

  it("pays nothing on an absence", () => {
    expect(calculate([inAfternoon(LICENCIA)]).afternoonBonuses).toEqual([]);
  });

  it("needs no afternoon rate on a date with no afternoon", () => {
    const noAfternoonRate: BonusSettings = { ...SETTINGS, afternoonRate: null };

    expect(calculate([assign(RIETER)], noAfternoonRate).afternoonBonuses).toEqual([]);
  });
});
