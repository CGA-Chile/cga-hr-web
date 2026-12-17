import { describe, expect, it } from "vitest";
import { isWorkingDay } from "@/domain/bonus/dayRate";
import { loadPeriod } from "@/sections/periods/queries";
import { loadCloseReport } from "@/sections/report/closeReport";
import { addDays } from "@/utils/chileDate";
import { appendPeriod, createEmployee, createPosition, service, unwrap } from "./support";

describe("the close report's scheme for a date", () => {
  it("ignores a scheme trigger the line settled at zero, like an afternoon on Packing ACM", async () => {
    const period = await appendPeriod("CLOSED", 30);
    let date = period.dateInside;
    while (!isWorkingDay(date, undefined)) date = addDays(date, 1);
    const [rieter, packingAcm] = [await createPosition(), await createPosition({ triggersEqualShare: true })];
    const settled = { date, settled_in_period_id: period.id };
    unwrap(
      await service
        .from("assignments")
        .insert([
          { ...settled, employee_id: await createEmployee(), position_id: rieter, settled_amount: 4_000, shift: "MORNING" },
          {
            ...settled,
            employee_id: await createEmployee(),
            position_id: packingAcm,
            settled_amount: 0,
            shift: "AFTERNOON",
          },
        ])
        .select("id"),
    );
    const closed = await loadPeriod(service, period.id);
    if (!closed) throw new Error("The arranged period is missing");

    const report = await loadCloseReport(service, closed);

    expect(report.rows.flatMap((row) => row.lines.map((line) => line.scheme))).toEqual(["POSITION_RATE", "POSITION_RATE"]);
  });
});
