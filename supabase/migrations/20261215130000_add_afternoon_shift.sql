-- The afternoon shift, schema only (docs/adr/0025, docs/DOMAIN.md §5e).
--
-- The shift becomes data of each assignment. Still one assignment per person and date: the unique
-- index (date, employee_id) does not change, so nobody works both shifts on the same day. Every
-- existing row is a morning, which is what the column defaults to.
--
-- The write, range, close and review functions do not read the shift yet. A second migration
-- teaches them; until then an afternoon can only be written by a direct update, which no screen does.
--
-- 1. public.shift and assignments.shift, MORNING by default.
-- 2. An absence is always a morning: a trigger normalises it rather than refusing the write.
-- 3. History records a change of shift as a movement.
-- 4. bonus_settings.afternoon_rate, versioned with the rest of the rates.
-- 5. create_bonus_settings_version carries it.
-- 6. set_afternoon_rate prices every version that has none, the first time.
-- 7. shift_settings: the afternoon colour, read by every member, written by the admin.
-- 8. afternoon_settlements: what each close paid for an afternoon, one row per person and date.

-- 1 -------------------------------------------------------------------------------------------

-- An enum rather than a catalogue table: each shift brings its own pay rule, which is code, so a
-- catalogue row could not add one on its own. A third shift is `alter type ... add value`.
create type public.shift as enum ('MORNING', 'AFTERNOON');

alter table public.assignments
  add column shift public.shift not null default 'MORNING';

create index assignments_afternoon_idx on public.assignments (date) where shift = 'AFTERNOON' and deleted_at is null;

-- 2 -------------------------------------------------------------------------------------------

-- Someone who did not come worked no shift. A trigger rather than each write function, so a range,
-- a single cell and an admin's correction all obey it, like the marks and the task.
create function private.morning_shift_on_absence() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.shift <> 'MORNING' and exists (
    select 1 from public.positions position
    where position.id = new.position_id and position.type = 'ABSENCE'
  ) then
    new.shift := 'MORNING';
  end if;
  return new;
end;
$$;

create trigger assignments_morning_shift_on_absence before insert or update on public.assignments
  for each row execute function private.morning_shift_on_absence();

-- 3 -------------------------------------------------------------------------------------------

alter table public.assignment_history
  add column previous_shift public.shift,
  add column new_shift public.shift;

create or replace function private.record_assignment_history() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  was_live boolean := tg_op = 'UPDATE' and old.deleted_at is null;
  is_live boolean := new.deleted_at is null;
  previous_position uuid := case when was_live then old.position_id end;
  new_position uuid := case when is_live then new.position_id end;
  previous_late boolean := case when was_live then old.late end;
  new_late boolean := case when is_live then new.late end;
  previous_late_notified boolean := case when was_live then old.late_notified end;
  new_late_notified boolean := case when is_live then new.late_notified end;
  previous_left_early boolean := case when was_live then old.left_early end;
  new_left_early boolean := case when is_live then new.left_early end;
  previous_bonus_task uuid := case when was_live then old.bonus_task_id end;
  new_bonus_task uuid := case when is_live then new.bonus_task_id end;
  previous_shift public.shift := case when was_live then old.shift end;
  new_shift public.shift := case when is_live then new.shift end;
begin
  if (previous_position, previous_late, previous_late_notified, previous_left_early, previous_bonus_task, previous_shift)
     is distinct from (new_position, new_late, new_late_notified, new_left_early, new_bonus_task, new_shift) then
    insert into public.assignment_history
      (assignment_id, date, employee_id, previous_position_id, new_position_id, previous_late, new_late,
       previous_late_notified, new_late_notified, previous_left_early, new_left_early,
       previous_bonus_task_id, new_bonus_task_id, previous_shift, new_shift, changed_by)
    values
      (new.id, new.date, new.employee_id, previous_position, new_position, previous_late, new_late,
       previous_late_notified, new_late_notified, previous_left_early, new_left_early,
       previous_bonus_task, new_bonus_task, previous_shift, new_shift, auth.uid());
  end if;
  return null;
end;
$$;

create or replace function private.guard_history_acknowledgement() returns trigger
language plpgsql as $$
begin
  if old.acknowledged_at is not null then
    raise exception 'History row % is already acknowledged', old.id;
  end if;
  if new.acknowledged_at is null then
    raise exception 'The only permitted change to a history row is acknowledging it';
  end if;
  if (new.assignment_id, new.date, new.employee_id, new.previous_position_id, new.new_position_id,
      new.previous_late, new.new_late, new.previous_late_notified, new.new_late_notified,
      new.previous_left_early, new.new_left_early, new.previous_bonus_task_id, new.new_bonus_task_id,
      new.previous_shift, new.new_shift, new.changed_by, new.changed_at, new.created_at, new.deleted_at)
     is distinct from
     (old.assignment_id, old.date, old.employee_id, old.previous_position_id, old.new_position_id,
      old.previous_late, old.new_late, old.previous_late_notified, old.new_late_notified,
      old.previous_left_early, old.new_left_early, old.previous_bonus_task_id, old.new_bonus_task_id,
      old.previous_shift, old.new_shift, old.changed_by, old.changed_at, old.created_at, old.deleted_at) then
    raise exception 'History row % records what happened and cannot be rewritten', old.id;
  end if;

  new.acknowledged_by := auth.uid();
  return new;
end;
$$;

-- 4 -------------------------------------------------------------------------------------------

-- Null on a version that predates the afternoon shift. An afternoon on a date of such a version is
-- a configuration gap the calculation reports, never a silent zero.
alter table public.bonus_settings
  add column afternoon_rate int check (afternoon_rate > 0);

-- 5 -------------------------------------------------------------------------------------------

drop function public.create_bonus_settings_version(date, int, int, jsonb, int, int, int, int, int, int, int, jsonb);

-- As before, with the afternoon rate. Left out, the new version keeps the current one's, so a
-- caller that predates it never takes the afternoon rate away.
create function public.create_bonus_settings_version(
  p_effective_from         date,
  p_daily_cap              int,
  p_max_amount_per_person  int,
  p_rates                  jsonb,
  p_saturday_day_rate      int,
  p_sunday_day_rate        int,
  p_holiday_day_rate       int,
  p_production_amount      int default null,
  p_compliance_amount      int default null,
  p_strike_deduction       int default null,
  p_strike_limit           int default null,
  p_task_rates             jsonb default '[]'::jsonb,
  p_afternoon_rate         int default null
) returns uuid
language plpgsql security invoker set search_path = '' as $$
declare
  current_version public.bonus_settings;
  new_version_id uuid;
begin
  if not private.is_admin() then
    raise exception 'Only an admin can change rates' using errcode = 'insufficient_privilege';
  end if;

  select * into current_version from public.bonus_settings
  where effective_to is null and deleted_at is null
  for update;

  if found then
    if p_effective_from <= current_version.effective_from then
      raise exception 'A new version must start after the current one (%)', current_version.effective_from
        using errcode = 'check_violation';
    end if;
    update public.bonus_settings set effective_to = p_effective_from - 1 where id = current_version.id;
  end if;

  insert into public.bonus_settings
    (effective_from, daily_cap, max_amount_per_person, saturday_day_rate, sunday_day_rate, holiday_day_rate,
     production_amount, compliance_amount, strike_deduction, strike_limit, afternoon_rate)
  values
    (p_effective_from, p_daily_cap, p_max_amount_per_person, p_saturday_day_rate, p_sunday_day_rate, p_holiday_day_rate,
     p_production_amount, p_compliance_amount, p_strike_deduction, p_strike_limit,
     coalesce(p_afternoon_rate, current_version.afternoon_rate))
  returning id into new_version_id;

  insert into public.bonus_position_rates (bonus_settings_id, position_id, amount)
  select new_version_id, (rate ->> 'position_id')::uuid, (rate ->> 'amount')::int
  from jsonb_array_elements(p_rates) rate;

  insert into public.bonus_task_rates (bonus_settings_id, bonus_task_id, amount)
  select new_version_id, (rate ->> 'bonus_task_id')::uuid, (rate ->> 'amount')::int
  from jsonb_array_elements(p_task_rates) rate;

  insert into public.bonus_task_rates (bonus_settings_id, bonus_task_id, amount)
  select new_version_id, carried.bonus_task_id, carried.amount
  from public.bonus_task_rates carried
  where carried.bonus_settings_id = current_version.id
    and carried.deleted_at is null
    and not exists (
      select 1 from jsonb_array_elements(p_task_rates) rate
      where (rate ->> 'bonus_task_id')::uuid = carried.bonus_task_id
    );

  return new_version_id;
end;
$$;

revoke execute on function public.create_bonus_settings_version from public, anon;
grant execute on function public.create_bonus_settings_version to authenticated;

-- 6 -------------------------------------------------------------------------------------------

-- The first afternoon rate goes into every version that has none, as a new task's amount does:
-- no date was an afternoon before this migration, so nothing already paid can change, and an
-- afternoon entered late on a date of an older version is still priced. A version that already has
-- one keeps it: changing the amount afterwards is a new version, like any rate. Returns how many
-- versions it priced.
create function public.set_afternoon_rate(p_amount int) returns int
language plpgsql security invoker set search_path = '' as $$
declare
  priced int;
begin
  if not private.is_admin() then
    raise exception 'Only an admin can change rates' using errcode = 'insufficient_privilege';
  end if;

  update public.bonus_settings
     set afternoon_rate = p_amount
   where afternoon_rate is null and deleted_at is null;
  get diagnostics priced = row_count;

  return priced;
end;
$$;

revoke execute on function public.set_afternoon_rate from public, anon;
grant execute on function public.set_afternoon_rate to authenticated;

-- 7 -------------------------------------------------------------------------------------------

-- One row, like attendance_settings. The colour is not an amount: the supervisor paints the sheet
-- with it, so every member reads it. Same format and check as bonus_tasks.color. It starts on one
-- of the curated swatches so an afternoon is never mistaken for a morning; the admin changes it.
create table public.shift_settings (
  id               uuid primary key default gen_random_uuid(),
  afternoon_color  text not null default '#6d4fc2' check (afternoon_color ~ '^#[0-9a-f]{6}$'),
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  deleted_at       timestamptz
);

create unique index shift_settings_single_row
  on public.shift_settings ((true)) where deleted_at is null;

create trigger shift_settings_set_updated_at before update on public.shift_settings
  for each row execute function private.set_updated_at();

alter table public.shift_settings enable row level security;

create policy "members read shift_settings" on public.shift_settings
  for select to authenticated using (private.is_member());
create policy "admins update shift_settings" on public.shift_settings
  for update to authenticated using (private.is_admin()) with check (private.is_admin());

insert into public.shift_settings default values;

-- 8 -------------------------------------------------------------------------------------------

-- One row per person and date, ever: an afternoon is paid once. A change after that is a review
-- item, never a second payment. amount is what this close paid, which on a day that already
-- settled something is the afternoon rate less that, and can be zero. Written only by close_period,
-- which the second migration teaches to fill it.
create table public.afternoon_settlements (
  id             uuid primary key default gen_random_uuid(),
  period_id      uuid not null references public.periods (id),
  assignment_id  uuid not null references public.assignments (id),
  employee_id    uuid not null references public.employees (id),
  date           date not null,
  amount         int not null check (amount >= 0),
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  deleted_at     timestamptz
);

create unique index afternoon_settlements_employee_date_key
  on public.afternoon_settlements (employee_id, date) where deleted_at is null;
create index afternoon_settlements_period_idx on public.afternoon_settlements (period_id);
create index afternoon_settlements_assignment_idx on public.afternoon_settlements (assignment_id);

create trigger afternoon_settlements_forbid_update before update on public.afternoon_settlements
  for each row execute function private.forbid_update();
create trigger afternoon_settlements_forbid_delete before delete on public.afternoon_settlements
  for each row execute function private.forbid_delete();

alter table public.afternoon_settlements enable row level security;

-- Written by close_period, which runs as the admin, while the period it closes is still open.
create policy "hr reads afternoon_settlements" on public.afternoon_settlements
  for select to authenticated using (private.sees_amounts());
create policy "the close inserts afternoon_settlements" on public.afternoon_settlements
  for insert to authenticated with check (private.is_admin() and private.is_open_period(period_id));
