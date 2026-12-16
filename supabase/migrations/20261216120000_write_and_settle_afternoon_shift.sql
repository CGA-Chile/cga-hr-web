-- The afternoon shift, functions (docs/adr/0025, docs/DOMAIN.md §5e and §7).
--
-- The first migration (20261215130000_add_afternoon_shift.sql) added the column, the rate and the
-- settlements table. This one teaches the write, range, close and review functions to read them.
--
-- 1. apply_assignment_operation writes the shift. Null keeps the stored one.
-- 2. apply_assignment_range writes the shift on every date, and answers the one each date held.
-- 3. afternoon_owed_days: the afternoons no close has paid, with what the day already paid.
-- 4. bonus_task_owed_days also counts what an afternoon settlement froze for the date.
-- 5. close_period settles the afternoons and refuses when they are not the ones the plan names.
-- 6. The review list covers a change of shift on a date of a closed period.

-- 1 -------------------------------------------------------------------------------------------

-- As before, with the shift. A null p_shift keeps what is stored, like the marks and the task, so a
-- write about anything else never turns an afternoon into a morning; a new cell with none is a
-- morning. On an absence the trigger of the first migration stores a morning whatever is passed,
-- and does so before the conflict check compares the rows, so excluded already holds it.

drop function public.apply_assignment_operation(uuid, date, uuid, uuid, text, boolean, boolean, boolean, uuid, boolean);

create function public.apply_assignment_operation(
  p_op_id             uuid,
  p_date              date,
  p_employee_id       uuid,
  p_position_id       uuid default null,
  p_note              text default null,
  p_late              boolean default null,
  p_late_notified     boolean default null,
  p_left_early        boolean default null,
  p_bonus_task_id     uuid default null,
  p_clear_bonus_task  boolean default false,
  p_shift             public.shift default null
) returns void
language plpgsql security invoker set search_path = '' as $$
declare
  newly_recorded int;
  is_absence boolean;
  stored public.assignments%rowtype;
  next_late boolean;
  next_late_notified boolean;
  next_left_early boolean;
  next_bonus_task uuid;
  next_shift public.shift;
begin
  insert into public.applied_operations (op_id) values (p_op_id)
  on conflict (op_id) where deleted_at is null do nothing;
  get diagnostics newly_recorded = row_count;
  if newly_recorded = 0 then
    return;
  end if;

  if p_position_id is null then
    update public.assignments
       set deleted_at = now()
     where date = p_date and employee_id = p_employee_id and deleted_at is null;
    return;
  end if;

  select coalesce(position.type = 'ABSENCE', false) into is_absence
  from public.positions position
  where position.id = p_position_id;

  select * into stored
  from public.assignments
  where date = p_date and employee_id = p_employee_id and deleted_at is null;

  next_late := not coalesce(is_absence, false) and coalesce(p_late, stored.late, false);
  next_late_notified := case when next_late then coalesce(p_late_notified, stored.late_notified) end;
  next_left_early := not coalesce(is_absence, false) and coalesce(p_left_early, stored.left_early, false);
  next_bonus_task := case when p_clear_bonus_task then null else coalesce(p_bonus_task_id, stored.bonus_task_id) end;
  next_shift := coalesce(p_shift, stored.shift, 'MORNING');

  insert into public.assignments
    (date, employee_id, position_id, note, late, late_notified, left_early, bonus_task_id, shift)
  values
    (p_date, p_employee_id, p_position_id, p_note, next_late, next_late_notified, next_left_early, next_bonus_task, next_shift)
  on conflict (date, employee_id) where deleted_at is null
  do update set position_id = excluded.position_id,
                note = excluded.note,
                late = excluded.late,
                late_notified = excluded.late_notified,
                left_early = excluded.left_early,
                bonus_task_id = excluded.bonus_task_id,
                shift = excluded.shift
  where (assignments.position_id, assignments.note, assignments.late, assignments.late_notified,
         assignments.left_early, assignments.bonus_task_id, assignments.shift)
        is distinct from
        (excluded.position_id, excluded.note, excluded.late, excluded.late_notified,
         excluded.left_early, excluded.bonus_task_id, excluded.shift);
end;
$$;

revoke execute on function public.apply_assignment_operation from public, anon;
grant execute on function public.apply_assignment_operation to authenticated;

-- 2 -------------------------------------------------------------------------------------------

-- As before, with the shift: every date gets p_shift, a morning unless said otherwise, because a
-- range says what each date is. A date already on that position and that shift stays the same. A
-- change of shift alone is a change, and it replaces the date like a change of position does: the
-- marks and the task described the day it was, and the answer carries them, with the shift it
-- held, so the undo can put everything back. An absence is a morning, so a range of absences
-- asked for in the afternoon finds a stored absence the same.

drop function public.apply_assignment_range(uuid, date[], uuid, text);

create function public.apply_assignment_range(
  p_employee_id uuid,
  p_dates       date[],
  p_position_id uuid default null,
  p_note        text default null,
  p_shift       public.shift default 'MORNING'
) returns table (
  changed_date           date,
  previous_position_id   uuid,
  previous_note          text,
  previous_late          boolean,
  previous_late_notified boolean,
  previous_left_early    boolean,
  previous_bonus_task_id uuid,
  previous_shift         public.shift
)
language plpgsql security invoker set search_path = '' as $$
declare
  day date;
  stored public.assignments%rowtype;
  target_shift public.shift := coalesce(p_shift, 'MORNING');
begin
  if not private.is_member() then
    raise exception 'Only members write assignments' using errcode = '42501';
  end if;
  if cardinality(p_dates) > 366 then
    raise exception 'A range covers at most 366 dates' using errcode = '22023';
  end if;

  if exists (select 1 from public.positions position where position.id = p_position_id and position.type = 'ABSENCE') then
    target_shift := 'MORNING';
  end if;

  for day in select distinct unnest(p_dates) order by 1 loop
    -- No FOR UPDATE: it would apply the update policy to the read, hide a paid row from an editor,
    -- and turn a date to skip into an insert that collides with it.
    select * into stored
    from public.assignments assignment
    where assignment.date = day and assignment.employee_id = p_employee_id and assignment.deleted_at is null;

    if stored.id is not null
       and stored.settled_in_period_id is not null
       and (p_position_id is null or not private.may_write_assignment(stored.settled_in_period_id)) then
      continue;
    end if;

    if p_position_id is null then
      if stored.id is null then
        continue;
      end if;
      update public.assignments set deleted_at = now() where id = stored.id;
    elsif stored.id is null then
      insert into public.assignments (date, employee_id, position_id, note, shift)
      values (day, p_employee_id, p_position_id, p_note, target_shift);
    elsif stored.position_id = p_position_id and stored.shift = target_shift then
      if p_note is null or p_note = stored.note then
        continue;
      end if;
      update public.assignments set note = p_note where id = stored.id;
    else
      update public.assignments
         set position_id = p_position_id,
             note = coalesce(p_note, stored.note),
             late = false,
             late_notified = null,
             left_early = false,
             bonus_task_id = null,
             shift = target_shift
       where id = stored.id;
    end if;

    changed_date := day;
    previous_position_id := stored.position_id;
    previous_note := stored.note;
    previous_late := stored.late;
    previous_late_notified := stored.late_notified;
    previous_left_early := stored.left_early;
    previous_bonus_task_id := stored.bonus_task_id;
    previous_shift := stored.shift;
    return next;
  end loop;
end;
$$;

revoke execute on function public.apply_assignment_range from public, anon;
grant execute on function public.apply_assignment_range to authenticated;

-- 3 -------------------------------------------------------------------------------------------

-- The afternoons no close has paid: a live afternoon with no task (the task wins and is paid as a
-- task) on a work position (an absence is a morning by trigger, checked again here so the view
-- never relies on it), with no afternoon settlement for that person and date. paid_amount is what
-- the date already froze for that person: the carding or day-rate stamp on any row, live or
-- deleted, and any task or afternoon settlement. The afternoon tops the day up to its rate and
-- never pays twice. A supervisor reads it without the settlements, which RLS hides; no screen of
-- theirs asks for it.
create view public.afternoon_owed_days with (security_invoker = true) as
select
  assignment.id             as assignment_id,
  assignment.date,
  assignment.employee_id,
  (
    coalesce((
      select sum(paid.settled_amount)
      from public.assignments paid
      where paid.employee_id = assignment.employee_id
        and paid.date = assignment.date
        and paid.settled_amount is not null
    ), 0)
    + coalesce((
      select sum(task.amount)
      from public.bonus_task_settlements task
      where task.employee_id = assignment.employee_id
        and task.date = assignment.date
        and task.deleted_at is null
    ), 0)
    + coalesce((
      select sum(afternoon.amount)
      from public.afternoon_settlements afternoon
      where afternoon.employee_id = assignment.employee_id
        and afternoon.date = assignment.date
        and afternoon.deleted_at is null
    ), 0)
  )::int                    as paid_amount
from public.assignments assignment
join public.positions position on position.id = assignment.position_id
where assignment.deleted_at is null
  and assignment.shift = 'AFTERNOON'
  and assignment.bonus_task_id is null
  and position.type <> 'ABSENCE'
  and not exists (
    select 1 from public.afternoon_settlements settled
    where settled.employee_id = assignment.employee_id
      and settled.date = assignment.date
      and settled.deleted_at is null
  );

-- 4 -------------------------------------------------------------------------------------------

-- As before, plus what an afternoon settlement froze for the date: a day paid as an afternoon and
-- then given a task tops up to the task's amount, never pays both.
create or replace view public.bonus_task_owed_days with (security_invoker = true) as
select
  assignment.id             as assignment_id,
  assignment.date,
  assignment.employee_id,
  assignment.bonus_task_id,
  (
    coalesce((
      select sum(paid.settled_amount)
      from public.assignments paid
      where paid.employee_id = assignment.employee_id
        and paid.date = assignment.date
        and paid.settled_amount is not null
    ), 0)
    + coalesce((
      select sum(afternoon.amount)
      from public.afternoon_settlements afternoon
      where afternoon.employee_id = assignment.employee_id
        and afternoon.date = assignment.date
        and afternoon.deleted_at is null
    ), 0)
  )::int                    as paid_amount
from public.assignments assignment
where assignment.deleted_at is null
  and assignment.bonus_task_id is not null
  and not exists (
    select 1 from public.bonus_task_settlements settled
    where settled.employee_id = assignment.employee_id
      and settled.date = assignment.date
      and settled.deleted_at is null
  );

-- 5 -------------------------------------------------------------------------------------------

drop function public.close_period(uuid, jsonb, text, date, jsonb, jsonb);

-- As before, with p_afternoon_settlements: [{ "assignment_id": uuid, "amount": int }, ...], one
-- entry for every afternoon owed on or before the period's end. Absent, it is none, which refuses
-- the close as soon as one afternoon is owed. The line's own check does not change: an afternoon on
-- a paid position is still in p_settlements, at 0 like a task holder, which stamps it and locks
-- the row to the admin.
create function public.close_period(
  p_period_id               uuid,
  p_settlements             jsonb,
  p_next_name               text,
  p_next_end                date,
  p_period_bonuses          jsonb default null,
  p_task_settlements        jsonb default null,
  p_afternoon_settlements   jsonb default null
) returns void
language plpgsql security invoker set search_path = '' as $$
declare
  period public.periods;
  outstanding int;
  stamped int;
  terms jsonb := p_period_bonuses -> 'terms';
  bonus text;
  task_settlements jsonb := coalesce(p_task_settlements, '[]'::jsonb);
  afternoon_settlements jsonb := coalesce(p_afternoon_settlements, '[]'::jsonb);
begin
  if not private.is_admin() then
    raise exception 'Only an admin can close a period' using errcode = 'insufficient_privilege';
  end if;

  select * into period from public.periods
  where id = p_period_id and deleted_at is null
  for update;
  if not found or period.status <> 'OPEN' then
    raise exception 'Period % is not open', p_period_id using errcode = 'check_violation';
  end if;

  select count(*) into outstanding
  from public.assignments assignment
  where assignment.deleted_at is null
    and assignment.settled_in_period_id is null
    and assignment.date <= period.end_date
    and private.is_paid_assignment(assignment.date, assignment.position_id);

  update public.assignments assignment
     set settled_in_period_id = period.id,
         settled_amount = (settlement ->> 'amount')::int
    from jsonb_array_elements(p_settlements) settlement
   where assignment.id = (settlement ->> 'assignment_id')::uuid
     and assignment.position_id = (settlement ->> 'position_id')::uuid
     and assignment.deleted_at is null
     and assignment.settled_in_period_id is null
     and assignment.date <= period.end_date;
  get diagnostics stamped = row_count;

  -- Anything added, removed or moved since the plan was made changes what is owed. Settle
  -- nothing rather than something the admin did not see.
  if stamped <> outstanding or stamped <> jsonb_array_length(p_settlements) then
    raise exception 'The assignments changed while the close was being prepared'
      using errcode = 'CG001';
  end if;

  -- The tasks owed are counted before any is paid: the insert below removes them from the view.
  select count(*) into outstanding
  from public.bonus_task_owed_days owed
  where owed.date <= period.end_date;

  insert into public.bonus_task_settlements (period_id, assignment_id, employee_id, date, bonus_task_id, amount)
  select period.id, owed.assignment_id, owed.employee_id, owed.date, owed.bonus_task_id, (entry ->> 'amount')::int
  from jsonb_array_elements(task_settlements) entry
  join public.bonus_task_owed_days owed
    on owed.assignment_id = (entry ->> 'assignment_id')::uuid
   and owed.bonus_task_id = (entry ->> 'bonus_task_id')::uuid
  where owed.date <= period.end_date;
  get diagnostics stamped = row_count;

  if stamped <> outstanding or stamped <> jsonb_array_length(task_settlements) then
    raise exception 'The bonus tasks changed while the close was being prepared'
      using errcode = 'CG001';
  end if;

  -- The same for the afternoons, counted before any is paid for the same reason. A task holder on
  -- an afternoon is not in the view, so the tasks paid above never meet it here.
  select count(*) into outstanding
  from public.afternoon_owed_days owed
  where owed.date <= period.end_date;

  insert into public.afternoon_settlements (period_id, assignment_id, employee_id, date, amount)
  select period.id, owed.assignment_id, owed.employee_id, owed.date, (entry ->> 'amount')::int
  from jsonb_array_elements(afternoon_settlements) entry
  join public.afternoon_owed_days owed
    on owed.assignment_id = (entry ->> 'assignment_id')::uuid
  where owed.date <= period.end_date;
  get diagnostics stamped = row_count;

  if stamped <> outstanding or stamped <> jsonb_array_length(afternoon_settlements) then
    raise exception 'The afternoons changed while the close was being prepared'
      using errcode = 'CG001';
  end if;

  if p_period_bonuses is not null then
    if terms is not null and terms <> 'null'::jsonb then
      -- The divisor is recounted here: a disagreement means a holiday moved after the plan was
      -- made, or the two copies of the working-day rule drifted. Either way, stop.
      if (terms ->> 'working_days')::int <> private.count_working_days(period.start_date, period.end_date) then
        raise exception 'The working days changed while the close was being prepared'
          using errcode = 'CG001';
      end if;
      update public.periods
         set working_days = (terms ->> 'working_days')::int,
             production_amount = (terms ->> 'production_amount')::int,
             compliance_amount = (terms ->> 'compliance_amount')::int,
             strike_deduction = (terms ->> 'strike_deduction')::int,
             strike_limit = (terms ->> 'strike_limit')::int
       where id = period.id;
    end if;

    insert into public.period_bonus_settlements
      (period_id, origin_period_id, employee_id, bonus, days, strikes, reprimanded, amount)
    select period.id,
           (entry ->> 'origin_period_id')::uuid,
           (entry ->> 'employee_id')::uuid,
           entry ->> 'bonus',
           (entry ->> 'days')::int,
           (entry ->> 'strikes')::int,
           (entry ->> 'reprimanded')::boolean,
           (entry ->> 'amount')::int
    from jsonb_array_elements(p_period_bonuses -> 'settlements') entry;

    -- Every day owed to a period with frozen terms, this one, now, or an earlier one, must be in
    -- the plan, exactly once.
    foreach bonus in array array['PRODUCTION', 'COMPLIANCE'] loop
      select count(*) into outstanding
      from public.assignments assignment
      join public.periods origin
        on assignment.date between origin.start_date and origin.end_date
       and origin.deleted_at is null
       and origin.working_days is not null
      where assignment.deleted_at is null
        and assignment.date <= period.end_date
        and case bonus
              when 'PRODUCTION' then assignment.production_settled_in_period_id
              else assignment.compliance_settled_in_period_id
            end is null
        and private.counts_for_period_bonus(assignment.date, assignment.position_id, bonus)
        and not private.was_counted_for_period_bonus(assignment.employee_id, assignment.date, bonus);

      if bonus = 'PRODUCTION' then
        update public.assignments assignment
           set production_settled_in_period_id = period.id
          from jsonb_array_elements(p_period_bonuses -> 'stamps') stamp
         where stamp ->> 'bonus' = bonus
           and assignment.id = (stamp ->> 'assignment_id')::uuid
           and assignment.position_id = (stamp ->> 'position_id')::uuid
           and assignment.deleted_at is null
           and assignment.production_settled_in_period_id is null
           and assignment.date <= period.end_date;
      else
        update public.assignments assignment
           set compliance_settled_in_period_id = period.id
          from jsonb_array_elements(p_period_bonuses -> 'stamps') stamp
         where stamp ->> 'bonus' = bonus
           and assignment.id = (stamp ->> 'assignment_id')::uuid
           and assignment.position_id = (stamp ->> 'position_id')::uuid
           and assignment.deleted_at is null
           and assignment.compliance_settled_in_period_id is null
           and assignment.date <= period.end_date;
      end if;
      get diagnostics stamped = row_count;

      if stamped <> outstanding
         or stamped <> (
           select count(*) from jsonb_array_elements(p_period_bonuses -> 'stamps') stamp
           where stamp ->> 'bonus' = bonus
         ) then
        raise exception 'The assignments changed while the close was being prepared'
          using errcode = 'CG001';
      end if;
    end loop;
  end if;

  update public.periods set status = 'CLOSED' where id = period.id;

  if not exists (
    select 1 from public.periods later
    where later.start_date > period.end_date and later.deleted_at is null
  ) then
    insert into public.periods (name, start_date, end_date)
    values (p_next_name, period.end_date + 1, p_next_end);
  end if;
end;
$$;

revoke execute on function public.close_period from public, anon;
grant execute on function public.close_period to authenticated;

-- 6 -------------------------------------------------------------------------------------------

-- A change of shift on a date of a closed period is a review item whatever the position: the
-- afternoon may now be owed, or already paid and now wrong. A row that does not exist counts as a
-- morning, so a new morning is not a change of shift but a new afternoon, or one removed, is. The
-- shift values are appended last, as a view replacement requires.
create or replace view public.review_history with (security_invoker = true) as
select
  history.id                    as history_id,
  history.assignment_id,
  history.date,
  history.employee_id,
  history.previous_position_id,
  history.new_position_id,
  history.changed_by,
  history.changed_at,
  period.id                     as period_id,
  history.acknowledged_at,
  history.acknowledged_by,
  'ASSIGNMENT'::text            as kind,
  null::boolean                 as previous_holiday,
  null::boolean                 as new_holiday,
  null::int                     as previous_day_rate,
  null::int                     as new_day_rate,
  history.previous_late,
  history.new_late,
  history.previous_late_notified,
  history.new_late_notified,
  history.previous_left_early,
  history.new_left_early,
  history.previous_bonus_task_id,
  history.new_bonus_task_id,
  history.previous_shift,
  history.new_shift
from public.assignment_history history
join public.assignments assignment on assignment.id = history.assignment_id
join lateral (
  select closed.id
  from public.periods closed
  where closed.status = 'CLOSED'
    and closed.deleted_at is null
    and history.changed_at > closed.closed_at
    and (
      closed.id = assignment.settled_in_period_id
      or closed.id = assignment.production_settled_in_period_id
      or closed.id = assignment.compliance_settled_in_period_id
      or (
        history.date between closed.start_date and closed.end_date
        and (
          private.is_paid_assignment(history.date, history.previous_position_id)
          or private.is_paid_assignment(history.date, history.new_position_id)
          or history.previous_bonus_task_id is distinct from history.new_bonus_task_id
          or coalesce(history.previous_shift, 'MORNING') is distinct from coalesce(history.new_shift, 'MORNING')
          or (
            closed.working_days is not null
            and (
              private.matters_for_period_bonuses(history.date, history.previous_position_id)
              or private.matters_for_period_bonuses(history.date, history.new_position_id)
              or coalesce(history.previous_late, false) is distinct from coalesce(history.new_late, false)
            )
          )
        )
      )
    )
  order by (closed.id is not distinct from assignment.settled_in_period_id) desc
  limit 1
) period on true
where history.deleted_at is null
union all
select
  history.id,
  null,
  history.date,
  null,
  null,
  null,
  history.changed_by,
  history.changed_at,
  closed.id,
  history.acknowledged_at,
  history.acknowledged_by,
  'CALENDAR',
  history.previous_holiday,
  history.new_holiday,
  history.previous_day_rate,
  history.new_day_rate,
  null,
  null,
  null,
  null,
  null,
  null,
  null,
  null,
  null,
  null
from public.calendar_date_history history
join public.periods closed
  on closed.status = 'CLOSED'
 and closed.deleted_at is null
 and history.date between closed.start_date and closed.end_date
 and history.changed_at > closed.closed_at
where history.deleted_at is null;
