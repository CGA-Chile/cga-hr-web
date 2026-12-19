import { beforeAll, describe, expect, it } from "vitest";
import {
  appendPeriod,
  createEmployee,
  createPosition,
  service,
  signInAs,
  uniqueDate,
  unwrap,
  type Client,
} from "./support";

let admin: Client;
let editor: Client;
let supervisor: Client;

beforeAll(async () => {
  ({ client: admin } = await signInAs("admin"));
  ({ client: editor } = await signInAs("editor"));
  ({ client: supervisor } = await signInAs("supervisor"));
});

async function assign(positionId: string, shift?: "MORNING" | "AFTERNOON") {
  return unwrap(
    await editor
      .from("assignments")
      .insert({ date: uniqueDate(), employee_id: await createEmployee(), position_id: positionId, shift })
      .select("id, employee_id, date, shift")
      .single(),
  );
}

async function shiftOf(assignmentId: string) {
  return unwrap(await service.from("assignments").select("shift").eq("id", assignmentId).single()).shift;
}

describe("assignments.shift", () => {
  it("is a morning unless the write says otherwise, which is every row that exists today", async () => {
    const assignment = await assign(await createPosition());

    expect(assignment.shift).toBe("MORNING");
  });

  it("holds an afternoon on any work position, on or off the line", async () => {
    const onLine = await assign(await createPosition(), "AFTERNOON");
    const offLine = await assign(await createPosition({ bonusEligible: false }), "AFTERNOON");

    expect([onLine.shift, offLine.shift]).toEqual(["AFTERNOON", "AFTERNOON"]);
  });

  it("refuses a shift that does not exist", async () => {
    const result = await service
      .from("assignments")
      .insert({
        date: uniqueDate(),
        employee_id: await createEmployee(),
        position_id: await createPosition(),
        // @ts-expect-error The generated type already refuses it; the database must too.
        shift: "NIGHT",
      });

    expect(result.error?.code).toBe("22P02");
  });

  it("keeps one assignment per person and date, so nobody works both shifts", async () => {
    const morning = await assign(await createPosition());
    const second = await editor.from("assignments").insert({
      date: morning.date,
      employee_id: morning.employee_id,
      position_id: await createPosition(),
      shift: "AFTERNOON",
    });

    expect(second.error?.code).toBe("23505");
  });
});

describe("an absence works no shift", () => {
  it("is written as a morning when the write asks for an afternoon, rather than refused", async () => {
    const assignment = await assign(await createPosition({ absence: true }), "AFTERNOON");

    expect(assignment.shift).toBe("MORNING");
  });

  it("turns an afternoon into a morning when the cell changes to an absence", async () => {
    const assignment = await assign(await createPosition(), "AFTERNOON");

    unwrap(
      await editor
        .from("assignments")
        .update({ position_id: await createPosition({ absence: true }) })
        .eq("id", assignment.id)
        .select("id"),
    );

    expect(await shiftOf(assignment.id)).toBe("MORNING");
  });
});

describe("assignment_history records a change of shift", () => {
  it("as a movement on the same position", async () => {
    const position = await createPosition();
    const assignment = await assign(position);

    unwrap(await editor.from("assignments").update({ shift: "AFTERNOON" }).eq("id", assignment.id).select("id"));

    const history = unwrap(
      await editor
        .from("assignment_history")
        .select("previous_position_id, new_position_id, previous_shift, new_shift")
        .eq("assignment_id", assignment.id)
        .order("changed_at"),
    );
    expect(history).toEqual([
      { previous_position_id: null, new_position_id: position, previous_shift: null, new_shift: "MORNING" },
      { previous_position_id: position, new_position_id: position, previous_shift: "MORNING", new_shift: "AFTERNOON" },
    ]);
  });
});

describe("shift_settings", () => {
  const update = (client: Client, color: string) =>
    client.from("shift_settings").update({ afternoon_color: color }).not("id", "is", null).select("afternoon_color");

  it("is one row that every member reads, starting on a colour", async () => {
    const rows = unwrap(await supervisor.from("shift_settings").select("afternoon_color"));

    expect(rows).toHaveLength(1);
    expect(rows[0]?.afternoon_color).toMatch(/^#[0-9a-f]{6}$/);
  });

  it("lets only the admin change the afternoon colour", async () => {
    const original = unwrap(await service.from("shift_settings").select("afternoon_color").single()).afternoon_color;

    expect(unwrap(await update(editor, "#0f766e"))).toHaveLength(0);
    expect(unwrap(await update(supervisor, "#0f766e"))).toHaveLength(0);
    expect(unwrap(await update(admin, "#0f766e"))).toEqual([{ afternoon_color: "#0f766e" }]);

    unwrap(await update(admin, original));
  });

  it("takes the same lowercase #rrggbb as a task's colour, and never none", async () => {
    expect((await update(admin, "#0F766E")).error?.code).toBe("23514");
    expect((await update(admin, "violet")).error?.code).toBe("23514");
    expect(
      (await admin.from("shift_settings").update({ afternoon_color: null as unknown as string }).not("id", "is", null))
        .error?.code,
    ).toBe("23502");
  });

  it("never holds a second row", async () => {
    expect((await admin.from("shift_settings").insert({})).error?.code).toBe("42501");
    expect((await service.from("shift_settings").insert({})).error?.code).toBe("23505");
  });
});

describe("the afternoon rate", () => {
  it("is a positive amount", async () => {
    const result = await service.from("bonus_settings").insert({
      effective_from: "1907-01-01",
      effective_to: "1907-12-31",
      daily_cap: 1,
      max_amount_per_person: 1,
      afternoon_rate: 0,
    });

    expect(result.error?.code).toBe("23514");
  });

  it("is hidden from the supervisor, like every rate", async () => {
    const rows = unwrap(await supervisor.from("bonus_settings").select("afternoon_rate"));

    expect(rows).toEqual([]);
  });

  it("is set by set_afternoon_rate on every version that has none, and never replaces one", async () => {
    const unpriced = unwrap(
      await service
        .from("bonus_settings")
        .insert({ effective_from: "1908-01-01", effective_to: "1908-12-31", daily_cap: 1, max_amount_per_person: 1 })
        .select("id")
        .single(),
    );
    const priced = unwrap(
      await service
        .from("bonus_settings")
        .insert({
          effective_from: "1909-01-01",
          effective_to: "1909-12-31",
          daily_cap: 1,
          max_amount_per_person: 1,
          afternoon_rate: 7_000,
        })
        .select("id")
        .single(),
    );

    const count = unwrap(await admin.rpc("set_afternoon_rate", { p_amount: 5_000 }));

    expect(count).toBeGreaterThanOrEqual(1);
    const rates = unwrap(
      await service.from("bonus_settings").select("id, afternoon_rate").in("id", [unpriced.id, priced.id]),
    );
    expect(new Map(rates.map((version) => [version.id, version.afternoon_rate]))).toEqual(
      new Map([
        [unpriced.id, 5_000],
        [priced.id, 7_000],
      ]),
    );
  });

  it("is set only by the admin", async () => {
    expect((await editor.rpc("set_afternoon_rate", { p_amount: 5_000 })).error?.code).toBe("42501");
    expect((await supervisor.rpc("set_afternoon_rate", { p_amount: 5_000 })).error?.code).toBe("42501");
  });
});

describe("afternoon_settlements", () => {
  async function afternoonIn(periodDate: string) {
    return unwrap(
      await service
        .from("assignments")
        .insert({ date: periodDate, employee_id: await createEmployee(), position_id: await createPosition(), shift: "AFTERNOON" })
        .select("id, employee_id, date")
        .single(),
    );
  }

  it("is append-only, one row per person and date, and read only by those who see amounts", async () => {
    const period = await appendPeriod("CLOSED");
    const afternoon = await afternoonIn(period.dateInside);
    const row = { period_id: period.id, assignment_id: afternoon.id, employee_id: afternoon.employee_id, date: afternoon.date };
    const settled = unwrap(await service.from("afternoon_settlements").insert({ ...row, amount: 5_000 }).select("id").single());

    expect((await service.from("afternoon_settlements").insert({ ...row, amount: 0 })).error?.code).toBe("23505");
    expect((await service.from("afternoon_settlements").update({ amount: 0 }).eq("id", settled.id)).error).not.toBeNull();
    expect((await service.from("afternoon_settlements").delete().eq("id", settled.id)).error).not.toBeNull();

    expect(unwrap(await admin.from("afternoon_settlements").select("id").eq("id", settled.id))).toHaveLength(1);
    expect(unwrap(await supervisor.from("afternoon_settlements").select("id").eq("id", settled.id))).toHaveLength(0);
  });

  it("refuses a write from anyone but a close of an open period", async () => {
    const period = await appendPeriod("CLOSED");
    const afternoon = await afternoonIn(period.dateInside);
    const row = {
      period_id: period.id,
      assignment_id: afternoon.id,
      employee_id: afternoon.employee_id,
      date: afternoon.date,
      amount: 5_000,
    };

    expect((await admin.from("afternoon_settlements").insert(row)).error?.code).toBe("42501");
    expect((await editor.from("afternoon_settlements").insert(row)).error?.code).toBe("42501");
  });

  it("never pays a negative amount", async () => {
    const period = await appendPeriod("CLOSED");
    const afternoon = await afternoonIn(period.dateInside);
    const result = await service.from("afternoon_settlements").insert({
      period_id: period.id,
      assignment_id: afternoon.id,
      employee_id: afternoon.employee_id,
      date: afternoon.date,
      amount: -1,
    });

    expect(result.error?.code).toBe("23514");
  });
});
