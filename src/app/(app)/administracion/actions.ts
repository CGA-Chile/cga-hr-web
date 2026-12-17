"use server";

import { revalidatePath } from "next/cache";
import { adminCopy } from "@/copy/admin";
import {
  afternoonColorSchema,
  afternoonRateSchema,
  bonusTaskSchema,
  employeeSchema,
  newBonusTaskSchema,
  positionSchema,
  rateVersionSchema,
  type AfternoonColorValues,
  type AfternoonRateValues,
  type BonusTaskValues,
  type EmployeeInput,
  type NewBonusTaskValues,
  type PositionValues,
  type RateVersionValues,
} from "@/schemas/admin";
import { createSupabaseServerClient } from "@/utils/supabase/server";

export type AdminResult = { message: string } | null;

const ADMIN_PATH = "/administracion";

/** Every write here is decided by RLS; these checks only turn refusals into plain Spanish. */
function messageFor(code: string, duplicate: string): string {
  if (code === "23505") return duplicate;
  if (code === "42501") return adminCopy.onlyAdmin;
  return adminCopy.unavailable;
}

export async function saveEmployee(id: string | null, input: EmployeeInput): Promise<AdminResult> {
  const parsed = employeeSchema.safeParse(input);
  if (!parsed.success) return { message: parsed.error.issues[0]?.message ?? adminCopy.unavailable };

  const row = {
    first_name: parsed.data.firstName,
    last_name: parsed.data.lastName,
    national_id: parsed.data.nationalId || null,
  };
  const supabase = await createSupabaseServerClient();
  const { error } = id
    ? await supabase.from("employees").update(row).eq("id", id)
    : await supabase.from("employees").insert(row);
  if (error) return { message: messageFor(error.code, adminCopy.employees.duplicateNationalId) };

  revalidatePath(ADMIN_PATH);
  return null;
}

/** Deactivating is how someone leaves: never a delete, so their days and payments survive. */
export async function setEmployeeActive(id: string, active: boolean): Promise<AdminResult> {
  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.from("employees").update({ active }).eq("id", id);
  if (error) return { message: messageFor(error.code, adminCopy.unavailable) };

  revalidatePath(ADMIN_PATH);
  return null;
}

export async function savePosition(id: string | null, input: PositionValues): Promise<AdminResult> {
  const parsed = positionSchema.safeParse(input);
  if (!parsed.success) return { message: parsed.error.issues[0]?.message ?? adminCopy.unavailable };

  const row = {
    code: parsed.data.code,
    name: parsed.data.name,
    abbreviation: parsed.data.abbreviation,
    type: parsed.data.type,
    bonus_eligible: parsed.data.bonusEligible,
    triggers_equal_share: parsed.data.triggersEqualShare,
    production_bonus: parsed.data.productionBonus,
    compliance_bonus: parsed.data.complianceBonus,
    compliance_strike: parsed.data.complianceStrike,
    display_order: parsed.data.displayOrder,
    active: parsed.data.active,
  };
  const supabase = await createSupabaseServerClient();
  const { error } = id
    ? await supabase.from("positions").update(row).eq("id", id)
    : await supabase.from("positions").insert(row);
  if (error?.code === "23514") return { message: adminCopy.positions.flagsDoNotFit };
  if (error) return { message: messageFor(error.code, adminCopy.positions.duplicateCode) };

  revalidatePath(ADMIN_PATH);
  return null;
}

export async function createRateVersion(input: RateVersionValues): Promise<AdminResult> {
  const parsed = rateVersionSchema.safeParse(input);
  if (!parsed.success) return { message: parsed.error.issues[0]?.message ?? adminCopy.unavailable };

  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.rpc("create_bonus_settings_version", {
    p_effective_from: parsed.data.effectiveFrom,
    p_daily_cap: parsed.data.dailyCap,
    p_max_amount_per_person: parsed.data.maxAmountPerPerson,
    p_rates: Object.entries(parsed.data.rates).map(([position_id, amount]) => ({ position_id, amount })),
    p_saturday_day_rate: parsed.data.saturdayDayRate,
    p_sunday_day_rate: parsed.data.sundayDayRate,
    p_holiday_day_rate: parsed.data.holidayDayRate,
    p_production_amount: parsed.data.productionAmount,
    p_compliance_amount: parsed.data.complianceAmount,
    p_strike_deduction: parsed.data.strikeDeduction,
    p_strike_limit: parsed.data.strikeLimit,
    p_task_rates: Object.entries(parsed.data.taskRates).map(([bonus_task_id, amount]) => ({ bonus_task_id, amount })),
    p_afternoon_rate: parsed.data.afternoonRate,
  });
  if (error?.code === "23514") return { message: adminCopy.rates.mustStartLater };
  if (error) return { message: messageFor(error.code, adminCopy.unavailable) };

  revalidatePath(ADMIN_PATH);
  return null;
}

/** The task and its amount in every rate version, in one call: create_bonus_task, docs/adr/0021. */
export async function createBonusTask(input: NewBonusTaskValues): Promise<AdminResult> {
  const parsed = newBonusTaskSchema.safeParse(input);
  if (!parsed.success) return { message: parsed.error.issues[0]?.message ?? adminCopy.unavailable };

  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.rpc("create_bonus_task", {
    p_name: parsed.data.name,
    p_amount: parsed.data.amount,
    ...(parsed.data.color && { p_color: parsed.data.color }),
  });
  if (error) return { message: messageFor(error.code, adminCopy.tasks.duplicateName) };

  revalidatePath(ADMIN_PATH);
  return null;
}

export async function saveBonusTask(id: string, input: BonusTaskValues): Promise<AdminResult> {
  const parsed = bonusTaskSchema.safeParse(input);
  if (!parsed.success) return { message: parsed.error.issues[0]?.message ?? adminCopy.unavailable };

  const supabase = await createSupabaseServerClient();
  const { error } = await supabase
    .from("bonus_tasks")
    .update({ name: parsed.data.name, active: parsed.data.active, color: parsed.data.color })
    .eq("id", id);
  if (error) return { message: messageFor(error.code, adminCopy.tasks.duplicateName) };

  revalidatePath(ADMIN_PATH);
  return null;
}

/** The first afternoon rate goes into every version that has none: set_afternoon_rate, docs/adr/0025. */
export async function setAfternoonRate(input: AfternoonRateValues): Promise<AdminResult> {
  const parsed = afternoonRateSchema.safeParse(input);
  if (!parsed.success) return { message: parsed.error.issues[0]?.message ?? adminCopy.unavailable };

  const supabase = await createSupabaseServerClient();
  const { data: priced, error } = await supabase.rpc("set_afternoon_rate", { p_amount: parsed.data.amount });
  if (error) return { message: messageFor(error.code, adminCopy.unavailable) };
  // Zero versions priced means nothing was saved: no version exists, or every one already had a rate.
  if (priced === 0) return { message: adminCopy.afternoon.nothingPriced };

  revalidatePath(ADMIN_PATH);
  return null;
}

/** shift_settings has one row; every member reads it to paint the sheet, only the admin writes it. */
export async function saveAfternoonColor(input: AfternoonColorValues): Promise<AdminResult> {
  const parsed = afternoonColorSchema.safeParse(input);
  if (!parsed.success) return { message: parsed.error.issues[0]?.message ?? adminCopy.unavailable };

  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase
    .from("shift_settings")
    .update({ afternoon_color: parsed.data.color })
    .is("deleted_at", null)
    .select("id");
  if (error) return { message: messageFor(error.code, adminCopy.unavailable) };
  if (data.length === 0) return { message: adminCopy.onlyAdmin };

  revalidatePath(ADMIN_PATH);
  revalidatePath("/planilla");
  return null;
}
